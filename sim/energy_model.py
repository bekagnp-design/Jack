"""Parametric system-level energy model: tokens per joule for Llama-3.1-8B on a photonic MVM engine.

Energy per token = linear-layer MACs x (laser + DAC + ADC + weight memory + tuning + digital) per MAC
                 + attention / KV-cache energy + embedding / LM-head + host + cooling (PUE).

All defaults are literature values collected in research R1-R5 (see docs/sources.md). Every term can be
overridden, so each architecture iteration in Stage 3 is a dict of overrides.
"""
from dataclasses import dataclass, field, asdict
import math

H_NU = 6.626e-34 * 3e8 / 1550e-9  # J per photon at 1550 nm (1.28e-19)


@dataclass
class Model:
    linear_macs: float = 7.0e9      # MACs/token in q,k,v,o,gate,up,down of Llama-3.1-8B (32 layers)
    lm_head_macs: float = 0.525e9   # 4096 x 128256
    layers: int = 32
    d_model: int = 4096
    kv_dim: int = 1024              # 8 KV heads x 128 (GQA)
    context: int = 4096             # average context length for attention cost
    weight_bytes: float = 8.0e9     # parameters (FP8 = 1 byte each)


@dataclass
class Arch:
    name: str = "baseline photonic"
    # analog engine
    fan_in: int = 64            # inputs summed optically per detector readout (per ADC sample)
    fan_out: int = 64           # rows sharing one DAC'ed input (optical broadcast)
    adc_bits: int = 8
    dac_bits: int = 8
    adc_pj: float = 1.0         # pJ per ADC sample incl. ~30% overhead
    dac_pj: float = 0.5         # pJ per DAC sample (modulator driver included)
    photons_margin: float = 4.0 # photons above the shot-noise floor (half-LSB -> 4x)
    optical_loss_db: float = 20.0
    laser_wpe: float = 0.10     # wall-plug efficiency per useful line
    wdm_channels: int = 1       # (affects throughput/area, not energy per MAC)
    # weights
    weight_mode: str = "hbm"    # "hbm" (streamed), "sram", "nonvolatile" (stationary, PCM/BTO/MEMS)
    weight_bits: int = 4
    batch: int = 64             # tokens sharing one weight fetch (decode batch)
    hbm_pj_per_bit: float = 3.0
    sram_pj_per_bit: float = 1.0
    reprogram_pj_per_weight: float = 5.0  # write energy, amortized over tokens_per_program
    tokens_per_program: float = 1e9
    # tuning / static power
    static_w: float = 0.0       # thermal locking, bias, control (W) for the whole engine
    throughput_tok_s: float = 1e4
    # digital side
    digital_pj_per_output: float = 2.0  # per ADC output: scale, accumulate, nonlinearity, norm
    attention_pj_per_mac: float = 0.3   # attention done digitally (dynamic x dynamic)
    kv_pj_per_bit: float = 3.0          # KV-cache read energy (HBM)
    kv_bits: int = 8
    lm_head_pj_per_mac: float = 0.3     # LM head digital (or on the optical engine if set lower)
    host_w: float = 0.0
    pue: float = 1.10


def photons_per_readout(bits: int, margin: float) -> float:
    # shot-noise limited SNR ~ sqrt(n). Need SNR ~ 2^bits (1 LSB rms) times margin^0.5 on amplitude
    return (2 ** bits) ** 2 * margin


def breakdown(a: Arch, m: Model = Model()) -> dict:
    macs = m.linear_macs
    e = {}
    # laser: photons at the detector per readout, shared over fan_in MACs, divided by loss and WPE
    n_ph = photons_per_readout(a.adc_bits, a.photons_margin)
    e_det = n_ph * H_NU / a.fan_in
    e["laser"] = e_det / (10 ** (-a.optical_loss_db / 10)) / a.laser_wpe * macs
    e["dac"] = a.dac_pj * 1e-12 / a.fan_out * macs
    e["adc"] = a.adc_pj * 1e-12 / a.fan_in * macs
    e["digital_post"] = a.digital_pj_per_output * 1e-12 / a.fan_in * macs
    params = macs  # one weight per MAC per token
    if a.weight_mode == "hbm":
        e["weights"] = params * a.weight_bits * a.hbm_pj_per_bit * 1e-12 / a.batch
    elif a.weight_mode == "sram":
        e["weights"] = params * a.weight_bits * a.sram_pj_per_bit * 1e-12 / a.batch
    else:
        e["weights"] = params * a.reprogram_pj_per_weight * 1e-12 / a.tokens_per_program
    e["static"] = a.static_w / a.throughput_tok_s
    att_macs = 2 * m.layers * m.context * m.kv_dim * 4  # QK^T and AV with GQA group of 4 query heads
    e["attention"] = att_macs * a.attention_pj_per_mac * 1e-12
    e["kv_cache"] = 2 * m.layers * m.context * m.kv_dim * a.kv_bits * a.kv_pj_per_bit * 1e-12
    e["lm_head"] = m.lm_head_macs * a.lm_head_pj_per_mac * 1e-12
    e["host"] = a.host_w / a.throughput_tok_s
    chip = sum(e.values())
    e["cooling_pue"] = chip * (a.pue - 1)
    total = chip + e["cooling_pue"]
    return {"name": a.name, "J_per_token": total, "tokens_per_J": 1 / total,
            "fJ_per_MAC_system": total / macs * 1e15,
            "terms_uJ": {k: v * 1e6 for k, v in e.items()}}


RUBIN_TOK_PER_J = 14.0  # facility-level, batched, MLPerf OUTPUT tokens per joule (R1)
# MLPerf Llama-3.1-8B mix: ~870 input + ~130 output tokens -> each output token costs ~6.6 processed
# tokens (prefill + decode). breakdown() returns energy per PROCESSED token, so convert before comparing.
PROCESSED_PER_OUTPUT = 6.6
RUBIN_PROCESSED_TOK_PER_J = RUBIN_TOK_PER_J * PROCESSED_PER_OUTPUT


def vs_rubin(r: dict) -> float:
    """Gain over Rubin at equal accounting: processed tokens/J vs Rubin processed tokens/J."""
    return r["tokens_per_J"] / RUBIN_PROCESSED_TOK_PER_J

if __name__ == "__main__":
    import json, sys
    r = breakdown(Arch())
    print(json.dumps(r, indent=1))
    print("output tokens/J (MLPerf mix):", r["tokens_per_J"] / PROCESSED_PER_OUTPUT)
    print("x Rubin:", vs_rubin(r))
