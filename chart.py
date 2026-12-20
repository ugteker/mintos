#!/home/copilot/voice/venv/bin/python
"""Zeichnet ein Diagramm (PNG) aus einer deklarativen Beschreibung. Eingabe JSON auf stdin,
Ausgabe {"ok": true} oder {"ok": false, "fehler": ...}. Es wird kein fremder Code ausgeführt."""
import json
import sys

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import is_color_like

GLOBAL_ARTEN = {"linie", "balken", "gestapelt", "flaeche", "gestapelt_flaeche", "torte", "streu", "histogramm"}
SERIEN_ARTEN = {"linie", "balken", "flaeche", "streu"}


def zahlen(werte):
    return [float("nan") if v is None else float(v) for v in werte]


def farbe(s, i):
    c = s.get("farbe")
    return c if isinstance(c, str) and is_color_like(c) else f"C{i % 10}"


def zeichne_serie(ax, art, s, i, x, n_balken, versatz_index):
    werte = zahlen(s["werte"])
    xs = zahlen(s["x"]) if s.get("x") else x
    name, c = s.get("name"), farbe(s, i)
    if art == "balken":
        w = 0.8 / max(n_balken, 1)
        ax.bar([p + (versatz_index - (n_balken - 1) / 2) * w for p in xs], [0 if v != v else v for v in werte], w, label=name, color=c)
    elif art == "flaeche":
        ax.fill_between(xs, werte, alpha=0.35, color=c, label=name)
        ax.plot(xs, werte, color=c, linewidth=1.5)
    elif art == "streu":
        ax.scatter(xs, werte, label=name, color=c, s=25)
    else:
        ax.plot(xs, werte, marker="o" if len(xs) <= 30 else None, linewidth=2, label=name, color=c)


def main():
    req = json.load(sys.stdin)
    labels = [str(v) for v in req.get("labels", [])]
    serien = req["serien"]
    art = req.get("art", "linie")
    if art not in GLOBAL_ARTEN:
        art = "linie"
    fig, ax = plt.subplots(figsize=(10, 5.5), dpi=120)
    x = list(range(len(labels)))
    n = len(serien)

    if art == "torte":
        werte = [max(v, 0) for v in zahlen(serien[0]["werte"])]
        farben = [farbe({}, i) for i in range(len(werte))]
        ax.pie(werte, labels=labels, autopct="%1.1f%%", startangle=90, colors=farben, textprops={"fontsize": 9})
        ax.axis("equal")
    elif art == "histogramm":
        werte = [v for v in zahlen(serien[0]["werte"]) if v == v]
        ax.hist(werte, bins=int(req.get("klassen", 10)), color=farbe(serien[0], 0), edgecolor="white")
        ax.set_xlabel(req.get("einheit", ""))
        ax.set_ylabel("Anzahl")
        ax.grid(True, alpha=0.3)
    else:
        ax2 = None
        unten = [0.0] * len(labels)
        arten = [s.get("art") if s.get("art") in SERIEN_ARTEN else art for s in serien]
        if art in ("gestapelt", "gestapelt_flaeche"):
            arten = ["gestapelt"] * n
        n_balken = sum(1 for a in arten if a == "balken")
        b_idx = 0
        for i, s in enumerate(serien):
            ziel = ax
            if s.get("achse") == "rechts":
                if ax2 is None:
                    ax2 = ax.twinx()
                ziel = ax2
            a = arten[i]
            if a == "gestapelt":
                werte = [0 if v != v else v for v in zahlen(s["werte"])]
                if art == "gestapelt_flaeche":
                    oben = [u + v for u, v in zip(unten, werte)]
                    ziel.fill_between(x, unten, oben, alpha=0.7, color=farbe(s, i), label=s.get("name"))
                    unten = oben
                else:
                    ziel.bar(x, werte, 0.7, bottom=unten, label=s.get("name"), color=farbe(s, i))
                    unten = [u + v for u, v in zip(unten, werte)]
            else:
                zeichne_serie(ziel, a, s, i, x, n_balken, b_idx)
                if a == "balken":
                    b_idx += 1
        if labels and not any(s.get("x") for s in serien):
            step = max(1, len(labels) // 12)
            ax.set_xticks(x[::step])
            ax.set_xticklabels(labels[::step], rotation=45, ha="right", fontsize=8)
        ax.set_ylabel(req.get("einheit", ""))
        if ax2 is not None:
            ax2.set_ylabel(req.get("einheit_rechts", ""))
        for l in req.get("linien", [])[:10]:
            ax.axhline(float(l["y"]), color="gray", linestyle="--", linewidth=1)
            if l.get("text"):
                ax.annotate(str(l["text"])[:60], (0, float(l["y"])), fontsize=8, color="gray", va="bottom")
        werte0 = zahlen(serien[0]["werte"])
        for a in req.get("annotationen", [])[:15]:
            i = int(a["index"])
            if 0 <= i < len(werte0):
                ax.annotate(str(a["text"])[:60], (x[i], werte0[i]), xytext=(0, 18), textcoords="offset points", ha="center", fontsize=8,
                            arrowprops={"arrowstyle": "->", "color": "gray"})
        ax.grid(True, alpha=0.3)
        handles, namen = ax.get_legend_handles_labels()
        if ax2 is not None:
            h2, n2 = ax2.get_legend_handles_labels()
            handles, namen = handles + h2, namen + n2
        if namen:
            ax.legend(handles, namen)
    ax.set_title(req.get("titel", ""))
    fig.tight_layout()
    fig.savefig(req["out"])


try:
    main()
    print(json.dumps({"ok": True}))
except Exception as e:  # noqa: BLE001
    print(json.dumps({"ok": False, "fehler": str(e)[:200]}))
