# Jack: photonic AI inference chip study

Public part of the feasibility study for a photonic NPU (programmable-weight LLM inference).
Unpublished inventions, the morphological matrix and architecture details are kept out of this repository.

## Contents

- `sim/photonic_mvm_sim.py`: noisy analog (photonic) matrix-vector multiplication simulator for small LLMs.
  Replaces every linear layer with a model of an optical MVM engine (DAC bits, weight bits, tiled analog fan-in,
  per-detector gain, ADC bits, additive noise, shot noise, optional Hadamard rotation) and reports
  WikiText-2 perplexity relative to FP32.
- `sim/energy_model.py`: parametric system-level energy model (tokens per joule on Llama-3.1-8B)
  with laser, DAC, ADC, weight memory, tuning, attention/KV-cache, LM head, host and PUE terms.

## Run

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install torch transformers pandas pyarrow huggingface_hub
python sim/photonic_mvm_sim.py --model <hf-model-dir> --data <wikitext-2-raw-v1 test parquet> \
  --configs configs.json --out results.csv --chunks 8
python sim/energy_model.py
```

`configs.json` is a list of objects such as
`{"name": "w6_dac8_adc8", "w_bits": 6, "dac_bits": 8, "adc_bits": 8, "tile": 64, "fs_mode": "max", "clip_k": 1.0, "photons": 1000}`.
