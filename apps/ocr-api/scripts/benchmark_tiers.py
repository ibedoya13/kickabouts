"""Benchmark PP-OCRv6 tiers (tiny / small / medium) on the sample screenshots.

Per tier measures: model disk size, engine load time, peak RSS, per-image
wall/CPU time (cold + warm pass), and extraction quality against
tests/expected_players.json (field-level comparison).

Each tier runs in its own subprocess so memory measurements are clean.

Usage:
    uv run python scripts/benchmark_tiers.py               # all tiers + report
    uv run python scripts/benchmark_tiers.py --tier small  # single tier (child mode)
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import resource
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

TIERS = ("tiny", "small", "medium")
OUT_DIR = ROOT / "output" / "benchmark"
EXPECTED = json.loads((ROOT / "tests" / "expected_players.json").read_text())

PLAYER_FIELDS = ("username", "platform", "team_name", "total_points")
STAT_FIELDS = (
    "offensive_positioning",
    "shooting",
    "dueling",
    "defensive_positioning",
    "passing",
    "dribbling",
)
FIELDS_PER_PLAYER = len(PLAYER_FIELDS) + len(STAT_FIELDS)


def _rss_mb() -> float:
    """Current RSS in MB (psutil ships with paddlex)."""
    import psutil

    return psutil.Process().memory_info().rss / 1024 / 1024


def _peak_rss_mb() -> float:
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    # macOS reports bytes, Linux kilobytes.
    return peak / 1024 / 1024 if sys.platform == "darwin" else peak / 1024


def _model_disk_mb(tier: str) -> float:
    base = Path.home() / ".paddlex" / "official_models"
    total = 0
    for suffix in ("det", "rec"):
        model_dir = base / f"PP-OCRv6_{tier}_{suffix}"
        total += sum(f.stat().st_size for f in model_dir.rglob("*") if f.is_file())
    return total / 1024 / 1024


def _compare(players: list[dict], expected: list[dict]) -> tuple[int, int, list[dict]]:
    """Field-level comparison, aligned left-to-right. Returns (matched, total, mismatches)."""
    mismatches: list[dict] = []
    matched = 0
    total = len(expected) * FIELDS_PER_PLAYER
    for i, exp in enumerate(expected):
        got = players[i] if i < len(players) else None
        for field in PLAYER_FIELDS:
            if got is not None and got.get(field) == exp[field]:
                matched += 1
            else:
                mismatches.append(
                    {"player": i, "field": field, "expected": exp[field], "got": None if got is None else got.get(field)}
                )
        for field in STAT_FIELDS:
            if got is not None and got["stats"].get(field) == exp["stats"][field]:
                matched += 1
            else:
                mismatches.append(
                    {
                        "player": i,
                        "field": f"stats.{field}",
                        "expected": exp["stats"][field],
                        "got": None if got is None else got["stats"].get(field),
                    }
                )
    if len(players) > len(expected):
        mismatches.append({"player": None, "field": "player_count", "expected": len(expected), "got": len(players)})
    return matched, total, mismatches


def run_tier(tier: str) -> dict:
    os.environ["OCR_MODEL_TIER"] = tier
    os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "True"

    import psutil

    from app.services.extraction import parse_players
    from app.services.ocr_engine import get_engine, run_ocr

    baseline_rss = _rss_mb()
    samples = sorted(p for p in (ROOT / "samples").iterdir() if p.suffix.lower() in {".png", ".jpg", ".jpeg"})

    t0 = time.perf_counter()
    get_engine()  # downloads models on first use
    load_s = time.perf_counter() - t0
    loaded_rss = _rss_mb()
    disk_mb = _model_disk_mb(tier)

    passes: dict[str, list[dict]] = {"cold": [], "warm": []}
    for pass_name in ("cold", "warm"):
        for path in samples:
            wall0 = time.perf_counter()
            cpu0 = time.process_time()
            ocr = run_ocr(path, path.name)
            wall_s = time.perf_counter() - wall0
            cpu_s = time.process_time() - cpu0
            players = [p.model_dump() for p in parse_players(ocr)]
            matched, total, mismatches = _compare(players, EXPECTED[path.stem])
            passes[pass_name].append(
                {
                    "image": path.name,
                    "wall_s": round(wall_s, 3),
                    "cpu_s": round(cpu_s, 3),
                    "ocr_lines": len(ocr.lines),
                    "mean_score": round(sum(l.score for l in ocr.lines) / max(len(ocr.lines), 1), 4),
                    "players_found": len(players),
                    "fields_matched": matched,
                    "fields_total": total,
                    "exact": matched == total and len(players) == len(EXPECTED[path.stem]),
                    "mismatches": mismatches,
                }
            )

    return {
        "tier": tier,
        "models": f"PP-OCRv6_{tier}_det + PP-OCRv6_{tier}_rec",
        "model_disk_mb": round(disk_mb, 1),
        "load_s": round(load_s, 2),
        "rss_baseline_mb": round(baseline_rss, 1),
        "rss_after_load_mb": round(loaded_rss, 1),
        "rss_peak_mb": round(_peak_rss_mb(), 1),
        "rss_end_mb": round(_rss_mb(), 1),
        "cpu_count": psutil.cpu_count(),
        "passes": passes,
    }


def _summary(result: dict) -> dict:
    warm = result["passes"]["warm"]
    walls = [r["wall_s"] for r in warm]
    matched = sum(r["fields_matched"] for r in warm)
    total = sum(r["fields_total"] for r in warm)
    return {
        "tier": result["tier"],
        "disk_mb": result["model_disk_mb"],
        "load_s": result["load_s"],
        "peak_rss_mb": result["rss_peak_mb"],
        "warm_avg_s": round(sum(walls) / len(walls), 2),
        "warm_min_s": min(walls),
        "warm_max_s": max(walls),
        "cpu_avg_s": round(sum(r["cpu_s"] for r in warm) / len(warm), 2),
        "exact_images": sum(r["exact"] for r in warm),
        "images": len(warm),
        "field_accuracy": round(matched / total, 4),
        "fields_matched": matched,
        "fields_total": total,
    }


def build_report(results: list[dict]) -> str:
    summaries = [_summary(r) for r in results]
    lines = [
        "# Benchmark PP-OCRv6 — tiny vs small vs medium",
        "",
        f"- Fecha: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        f"- Máquina: {platform.machine()}, {platform.system()} {platform.release()}, {results[0]['cpu_count']} CPUs lógicas",
        f"- Capturas: {len(results[0]['passes']['warm'])} screenshots 1920×1080 de eFootball Team Evaluation (2–3 columnas)",
        "- Método: un subprocess por tier; 2 pasadas (cold/warm); latencia = pasada warm; "
        "calidad = comparación campo a campo (10 campos/jugador) contra `tests/expected_players.json`",
        "",
        "## Resumen (pasada warm)",
        "",
        "| Tier | Modelos (MB) | Carga (s) | RAM pico (MB) | Latencia media (s) | min–max (s) | CPU medio (s) | Capturas exactas | Precisión campos |",
        "| ---- | ------------ | --------- | ------------- | ------------------ | ----------- | ------------- | ---------------- | ---------------- |",
    ]
    for s in summaries:
        lines.append(
            f"| {s['tier']} | {s['disk_mb']} | {s['load_s']} | {s['peak_rss_mb']} | {s['warm_avg_s']} | "
            f"{s['warm_min_s']}–{s['warm_max_s']} | {s['cpu_avg_s']} | {s['exact_images']}/{s['images']} | "
            f"{s['fields_matched']}/{s['fields_total']} ({s['field_accuracy'] * 100:.1f}%) |"
        )

    lines += ["", "## Latencia por captura (warm, segundos)", "", "| Captura | " + " | ".join(s["tier"] for s in summaries) + " |", "| --- | " + " | ".join("---" for _ in summaries) + " |"]
    images = [r["image"] for r in results[0]["passes"]["warm"]]
    for i, image in enumerate(images):
        row = [f"{results[j]['passes']['warm'][i]['wall_s']}" for j in range(len(results))]
        lines.append(f"| {image} | " + " | ".join(row) + " |")

    lines += ["", "## Calidad de extracción (warm)", ""]
    for r in results:
        lines.append(f"### {r['tier']}")
        lines.append("")
        any_mismatch = False
        for rec in r["passes"]["warm"]:
            if rec["mismatches"]:
                any_mismatch = True
                lines.append(f"- `{rec['image']}` ({rec['fields_matched']}/{rec['fields_total']} campos):")
                for m in rec["mismatches"]:
                    lines.append(f"  - jugador {m['player']}, `{m['field']}`: esperado {m['expected']!r}, obtenido {m['got']!r}")
        if not any_mismatch:
            lines.append("- Sin discrepancias: todas las capturas exactas.")
        lines.append("")

    lines += [
        "## Notas",
        "",
        "- RAM pico = `ru_maxrss` del proceso completo (incluye intérprete + PaddlePaddle + modelos).",
        "- CPU medio = segundos de CPU (todas las threads) por imagen; ≈ latencia wall indica ~1 núcleo efectivo.",
        "- La pasada cold incluye inicialización perezosa del predictor; se reporta en el JSON crudo.",
        "- La carga del primer tier ejecutado incluye la descarga de modelos; los demás usan caché.",
        "- Resultados crudos: `output/benchmark/{tier}.json`.",
        "",
        "## Conclusiones",
        "",
    ]
    perfect = [s["tier"] for s in summaries if s["exact_images"] == s["images"]]
    if perfect:
        lines.append(f"- Extracción 100% exacta: **{', '.join(perfect)}**.")
    mismatch_fields = {
        m["field"] for r in results for rec in r["passes"]["warm"] for m in rec["mismatches"]
    }
    if mismatch_fields and mismatch_fields <= {"username"}:
        lines.append(
            "- Todas las discrepancias son de username (confusión dígito `0` ↔ letra `O`); "
            "los campos numéricos (total + 6 stats) son correctos en los tres tiers."
        )
    best = min((s for s in summaries if s["exact_images"] == s["images"]), key=lambda s: s["warm_avg_s"], default=None)
    if best:
        lines.append(
            f"- Recomendación: **{best['tier']}** — el tier más rápido y liviano con extracción perfecta "
            f"({best['warm_avg_s']} s/captura, {best['peak_rss_mb']} MB pico)."
        )
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tier", choices=TIERS, help="run a single tier (child mode)")
    args = parser.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    if args.tier:
        result = run_tier(args.tier)
        dest = OUT_DIR / f"{args.tier}.json"
        dest.write_text(json.dumps(result, indent=2, ensure_ascii=False))
        s = _summary(result)
        print(
            f"[{args.tier}] disk={s['disk_mb']} MB load={s['load_s']} s peak_rss={s['peak_rss_mb']} MB "
            f"warm_avg={s['warm_avg_s']} s exact={s['exact_images']}/{s['images']} "
            f"fields={s['fields_matched']}/{s['fields_total']}"
        )
        return

    results = []
    for tier in TIERS:
        print(f"--- running tier: {tier} ---", flush=True)
        subprocess.run([sys.executable, str(Path(__file__).resolve()), "--tier", tier], check=True)
        results.append(json.loads((OUT_DIR / f"{tier}.json").read_text()))

    (OUT_DIR / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False))
    report = build_report(results)
    (OUT_DIR / "REPORT.md").write_text(report)
    print("\n" + report)


if __name__ == "__main__":
    main()
