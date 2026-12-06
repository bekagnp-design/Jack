"""Noisy analog (photonic) matrix-vector multiplication simulator for small LLMs.

Every nn.Linear in the transformer blocks is replaced by PhotonicLinear, which models
an analog optical MVM engine:

  digital x --DAC(b_dac)--> optical amplitude --x W (b_w, programmable)--> photodetector
  partial sums over tiles of T inputs --> analog noise (thermal/RIN + shot) --> ADC(b_adc)
  --> digital accumulation across tiles.

Knobs (all per run):
  w_bits     weight precision (per-output-channel symmetric quantization)
  dac_bits   input precision (per-token absmax quantization)
  adc_bits   output precision of each tile partial sum
  tile       analog fan-in per detector (inputs summed optically before one ADC);
             0 means the whole row is summed in analog (one ADC per output)
  noise      additive Gaussian noise, as a fraction of the ADC full scale
  photons    photons collected per detector readout when every input and weight of the tile is at
             full scale (|x|=|w|=1): this is what the laser must supply, so it sets laser energy.
             0 disables shot noise. Noise follows TOTAL optical power, not the net signed sum:
  shot_mode  "intensity": differential (+/- rail) intensity encoding; photon count scales with
             sum_i |x_i||w_i|, var = T * sum|x w| / photons (normalized units)
             "homodyne": strong local oscillator, signal-independent, var = T^2 / photons
  hadamard   apply a block Hadamard rotation (size = tile) to inputs/weights first,
             which spreads activation outliers so low-bit DAC/ADC suffice
  fs_mode    "rms": ADC full scale = clip_k * RMS per detector; "max": clip_k * max |partial sum|
  clip_k     multiplier for the calibrated full scale

Metric: WikiText-2 test perplexity, relative to the FP32 reference.
"""
import argparse, csv, json, math, os, time

import torch
import torch.nn as nn
from transformers import AutoModelForCausalLM, AutoTokenizer


def hadamard(n: int) -> torch.Tensor:
    assert n & (n - 1) == 0, "Hadamard size must be a power of two"
    H = torch.ones(1, 1)
    while H.shape[0] < n:
        H = torch.cat([torch.cat([H, H], 1), torch.cat([H, -H], 1)], 0)
    return H / math.sqrt(n)


def quant_sym(x, bits, dim):
    if bits <= 0 or bits >= 16:
        return x
    qmax = 2 ** (bits - 1) - 1
    s = x.abs().amax(dim=dim, keepdim=True).clamp_min(1e-12) / qmax
    return torch.round(x / s).clamp(-qmax, qmax) * s


class PhotonicLinear(nn.Module):
    def __init__(self, lin: nn.Linear, cfg: dict, gen: torch.Generator):
        super().__init__()
        self.cfg, self.gen = cfg, gen
        W = lin.weight.detach().float()
        self.bias = None if lin.bias is None else lin.bias.detach().float()
        self.out_f, self.in_f = W.shape
        T = cfg["tile"] if cfg["tile"] > 0 else self.in_f
        if self.in_f % T:
            T = self.in_f  # fall back to full-row analog sum
        self.T, self.nT = T, self.in_f // T
        self.H = None
        if cfg["hadamard"] and (T & (T - 1) == 0):
            self.H = hadamard(T)
            W = (W.view(self.out_f, self.nT, T) @ self.H.T).view(self.out_f, self.in_f)
        # weights: one scale per (output, tile) group -- a per-detector gain in hardware
        self.W = quant_sym(W.view(self.out_f, self.nT, self.T), cfg["w_bits"], dim=2).view(self.out_f, self.in_f)
        # per (output, tile) weight scale: the optical domain sees |w| <= 1
        self.sw = self.W.view(self.out_f, self.nT, self.T).abs().amax(2).clamp_min(1e-12)  # (out, nT)
        self.fs = None  # ADC full scale, calibrated on first call

    def forward(self, x):
        c = self.cfg
        shp = x.shape
        x = x.reshape(-1, self.in_f).float()
        if self.H is not None:
            x = (x.view(-1, self.nT, self.T) @ self.H.T).reshape(-1, self.in_f)
        # DAC: block-floating-point input, one scale per (token, tile); the optical domain sees [-1, 1]
        xt = x.view(-1, self.nT, self.T)
        sx = xt.abs().amax(dim=2, keepdim=True).clamp_min(1e-12)  # (N, nT, 1)
        xt = xt / sx
        if 0 < c["dac_bits"] < 16:
            q = 2 ** (c["dac_bits"] - 1) - 1
            xt = torch.round(xt * q) / q
        Wt = self.W.view(self.out_f, self.nT, self.T)
        p = torch.einsum("bnt,ont->bon", xt, Wt)  # (N, out, nT) normalized partial sums per detector
        if not (c["adc_bits"] <= 0 and c["noise"] == 0 and c["photons"] == 0):
            if self.fs is None:
                # per-detector gain calibration: full scale = clip_k * RMS for each (out, tile)
                if c["fs_mode"] == "max":  # no clipping: full scale = max |p| seen in calibration
                    self.fs = c["clip_k"] * p.abs().amax(0, keepdim=True) + 1e-12
                else:  # clip at clip_k x RMS (more resolution, some clipping)
                    self.fs = c["clip_k"] * p.pow(2).mean(0, keepdim=True).sqrt() + 1e-12
            fs = self.fs
            if c["photons"] > 0:
                T, sw = self.T, self.sw.unsqueeze(0)  # (1, out, nT)
                if c.get("shot_mode", "intensity") == "homodyne":
                    var_n = torch.full_like(p, T * T / c["photons"])
                else:  # total optical power on both rails ~ sum |x||w|
                    s_abs = torch.einsum("bnt,ont->bon", xt.abs(), Wt.abs()) / sw
                    var_n = T * s_abs / c["photons"]
                p = p + sw * var_n.sqrt() * torch.randn(p.shape, generator=self.gen)
            if c["noise"] > 0:
                p = p + c["noise"] * fs * torch.randn(p.shape, generator=self.gen)
            if c["adc_bits"] > 0:
                q = 2 ** (c["adc_bits"] - 1) - 1
                p = torch.round(torch.maximum(torch.minimum(p, fs), -fs) / fs * q) / q * fs
        y = (p * sx.transpose(1, 2)).sum(-1)  # rescale each tile digitally, accumulate
        if self.bias is not None:
            y = y + self.bias
        return y.view(*shp[:-1], self.out_f).to(torch.float32)


def patch(model, cfg, seed=0):
    gen = torch.Generator().manual_seed(seed)
    n = 0
    for name, mod in list(model.named_modules()):
        for cname, child in list(mod.named_children()):
            if isinstance(child, nn.Linear) and "lm_head" not in f"{name}.{cname}":
                setattr(mod, cname, PhotonicLinear(child, cfg, gen))
                n += 1
    return n


@torch.no_grad()
def perplexity(model, ids, seq, n_chunks):
    nll, cnt = 0.0, 0
    for i in range(n_chunks):
        chunk = ids[:, i * seq:(i + 1) * seq]
        if chunk.shape[1] < seq:
            break
        out = model(chunk, labels=chunk)
        nll += out.loss.item() * (seq - 1)
        cnt += seq - 1
    return math.exp(nll / cnt)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--data", required=True, help="path to wikitext-2-raw-v1 test parquet")
    ap.add_argument("--configs", required=True, help="JSON list of configs")
    ap.add_argument("--out", required=True)
    ap.add_argument("--seq", type=int, default=512)
    ap.add_argument("--chunks", type=int, default=8)
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    torch.set_num_threads(a.threads)
    import pandas as pd
    text = "\n\n".join(pd.read_parquet(a.data)["text"].tolist())
    tok = AutoTokenizer.from_pretrained(a.model)
    ids = tok(text, return_tensors="pt").input_ids[:, : a.seq * a.chunks + 1]
    base = dict(w_bits=0, dac_bits=0, adc_bits=0, tile=64, noise=0.0, photons=0, shot_mode="intensity", hadamard=False, clip_k=4.0, fs_mode="rms")
    configs = json.load(open(a.configs))
    t0 = time.time()
    ref_model = AutoModelForCausalLM.from_pretrained(a.model, torch_dtype=torch.float32).eval()
    ref = perplexity(ref_model, ids, a.seq, a.chunks)
    del ref_model
    print(f"reference ppl {ref:.3f} ({time.time()-t0:.0f}s)", flush=True)
    new = not os.path.exists(a.out)
    with open(a.out, "a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(["model", "name", *base.keys(), "ppl", "ref_ppl", "delta_pct", "seconds"])
        for c in configs:
            cfg = {**base, **c}
            t = time.time()
            m = AutoModelForCausalLM.from_pretrained(a.model, torch_dtype=torch.float32).eval()
            patch(m, cfg)
            ppl = perplexity(m, ids, a.seq, a.chunks)
            del m
            d = 100 * (ppl / ref - 1)
            w.writerow([os.path.basename(a.model), c.get("name", ""), *[cfg[k] for k in base], f"{ppl:.4f}", f"{ref:.4f}", f"{d:.3f}", f"{time.time()-t:.0f}"])
            f.flush()
            print(f"{c.get('name','')}: ppl {ppl:.3f} ({d:+.2f}%) {time.time()-t:.0f}s", flush=True)


if __name__ == "__main__":
    main()
