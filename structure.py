# MARS Brain: read Qwen4's structure from the merged GGUF header (metadata + tensor names only,
# never tensor data). Opens the file read-only.
# usage: python3 -I structure.py [gguf] > www/brain.json
import sys, struct, json, re, os

P = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser(
    "~/models/neurondump/Qwen4-35B-A3B-Q4_K_M-merged.gguf")
SZ = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}
FMT = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?", 10: "<Q", 11: "<q", 12: "<d"}

with open(P, "rb") as f:
    rd = f.read
    u32 = lambda: struct.unpack("<I", rd(4))[0]
    u64 = lambda: struct.unpack("<Q", rd(8))[0]
    s = lambda: rd(u64()).decode("utf-8", "replace")

    def val(t):
        if t == 8:
            return s()
        if t == 9:  # array: keep small ones, skip big ones (vocab etc.)
            et, n = u32(), u64()
            if et == 8:
                items = [s() for _ in range(n)]
                return items if n <= 64 else None
            if et == 9:
                raise ValueError("nested array")
            raw = rd(SZ[et] * n)
            return [struct.unpack_from(FMT[et], raw, i * SZ[et])[0] for i in range(n)] if n <= 256 else None
        return struct.unpack(FMT[t], rd(SZ[t]))[0]

    assert rd(4) == b"GGUF" and u32() == 3, "not a GGUF v3 file"
    n_tensors, n_kv = u64(), u64()
    kv = {}
    for _ in range(n_kv):
        k = s()
        kv[k] = val(u32())
    names = []
    for _ in range(n_tensors):
        name = s()
        nd = u32()
        rd(8 * nd + 4 + 8)  # dims, type, offset
        names.append(name)

arch = kv["general.architecture"]
g = lambda k: kv.get(f"{arch}.{k}")
n_layers = g("block_count")

roles = {}
for n in names:
    m = re.match(r"blk\.(\d+)\.(.+)\.(weight|bias)$", n)
    if m:
        roles.setdefault(int(m.group(1)), set()).add(m.group(2))

interval = g("full_attention_interval")
layers = []
for i in range(n_layers):
    r = roles.get(i, set())
    if interval:
        full = (i + 1) % interval == 0
    else:  # fall back to tensor names: full attention has separate q/k projections
        full = "attn_q" in r and "attn_k" in r
    layers.append({"i": i, "attn": "full" if full else "linear",
                   "moe": any(x.endswith("_exps") for x in r),
                   "shared": any(x.endswith("_shexp") for x in r)})

out = {"model": kv.get("general.name") or os.path.basename(P), "arch": arch, "layers": layers,
       "experts": g("expert_count"), "experts_used": g("expert_used_count"),
       "embed": g("embedding_length"), "heads": g("attention.head_count"),
       "kv_heads": g("attention.head_count_kv"), "full_attention_interval": interval}
json.dump(out, sys.stdout, separators=(",", ":"))

full_ids = [l["i"] for l in layers if l["attn"] == "full"]
print(f"{arch}: {n_layers} layers; full attention {len(full_ids)} {full_ids}; "
      f"experts {out['experts']} (used {out['experts_used']}); "
      f"moe layers {sum(l['moe'] for l in layers)}; shared expert layers {sum(l['shared'] for l in layers)}; "
      f"interval key {interval}", file=sys.stderr)
