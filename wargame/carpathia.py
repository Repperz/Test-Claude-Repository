#!/usr/bin/env python3
"""Monte Carlo wargame: 20,000 modern US troops vs 594,000 Waffen-SS, Carpathians, July 1944.

Standard library only.
    python3 carpathia.py                 # baseline + scenarios + drivers
    python3 carpathia.py -n 20000 --seed 7

Every number in PRIORS is a judgement call, not a measurement. Edit them and rerun.
"Casualties" = killed + wounded. "Permanent" losses exclude wounded who return to duty.
"""
import argparse
import math
import random
from statistics import mean, quantiles

US0, GE0 = 20_000, 594_000
MAX_DAYS = 365

# (low, high, kind): "u" = uniform, "log" = log-uniform (for order-of-magnitude doubt)
PRIORS = {
    # German assaults
    "attack_prob":      (0.35, 0.85, "u"),        # chance of a major assault on a given day
    "assault_cap":      (15_000, 50_000, "log"),  # most men the terrain lets them commit per day
    "assault_loss":     (0.08, 0.25, "log"),      # share of attackers hit by direct fire
    "exchange":         (10, 40, "log"),          # German:US losses in close combat, fresh defenders
    # US long-range fires
    "us_tubes":         (54, 72, "u"),
    "us_rounds":        (150, 400, "u"),          # per tube per day
    "rounds_per_cas":   (8, 40, "log"),           # vs attackers in the open, drone-observed
    "apache_sorties":   (2, 4, "u"),              # per available aircraft per day
    "cas_per_sortie":   (4, 20, "log"),
    "apache_loss":      (0.0005, 0.005, "log"),   # crew lost per sortie (crews not replaced)
    # German artillery
    "ge_tubes":         (1_200, 3_000, "u"),
    "ge_rounds":        (50, 150, "u"),
    "shells_per_cas":   (500, 5_000, "log"),      # vs dug-in, dispersed troops
    "counterbattery":   (0.3, 0.8, "u"),          # share of German fire suppressed at the start
    # Learning, fatigue, morale
    "adapt_days":       (7, 25, "u"),             # time constant for Germans learning
    "adapt_max":        (0.3, 0.7, "u"),          # eventual cut in US long-range effectiveness
    "fatigue_max":      (0.1, 0.4, "u"),          # eventual cut in US close-combat edge
    "ge_break":         (0.25, 0.55, "u"),        # permanent losses at which each side collapses
    "us_break":         (0.50, 0.80, "u"),
}
US_PERMANENT, GE_PERMANENT = 0.60, 0.70   # share of casualties who never return to duty
US_KILLED, GE_KILLED = 0.20, 0.30         # share of casualties killed
TANKS0, CREW = 700, 5                     # hulls are resupplied, crews are not


def draw(rng, fixed=None):
    p = {}
    for k, (lo, hi, kind) in PRIORS.items():
        p[k] = rng.uniform(lo, hi) if kind == "u" else math.exp(rng.uniform(math.log(lo), math.log(hi)))
    p.update(fixed or {})
    return p


def battle(p, rng):
    us, ge = float(US0), float(GE0)
    us_cas = ge_cas = tank_losses = 0.0
    apaches, tank_crews = 24.0, float(TANKS0)

    for day in range(1, MAX_DAYS + 1):
        adapt = p["adapt_max"] * (1 - math.exp(-day / p["adapt_days"]))
        fatigue = p["fatigue_max"] * (1 - math.exp(-day / 20))
        strength = us / US0
        attack = rng.random() < p["attack_prob"]
        luck = rng.lognormvariate(0, 0.35)

        # US long-range fires: 30% of artillery goes to counterbattery; targets are scarcer
        # on days without an assault. Guns still need crews, hence `strength`.
        exposure = 1.0 if attack else 0.3
        arty = p["us_tubes"] * p["us_rounds"] * 0.7 / p["rounds_per_cas"] * strength
        sorties = apaches * 0.7 * p["apache_sorties"]
        air = sorties * p["cas_per_sortie"]
        ge_hit = (arty + air) * exposure * (1 - adapt)
        apaches = max(0.0, apaches - sorties * p["apache_loss"])

        # German artillery, blunted by counterbattery that fades as they learn to move and hide
        suppressed = p["counterbattery"] * (1 - 0.5 * adapt) * strength
        shells = p["ge_tubes"] * p["ge_rounds"] * (ge / GE0) * (1 - suppressed)
        us_hit = shells / p["shells_per_cas"] * strength

        if attack:
            men = min(p["assault_cap"], 0.15 * ge)
            # A thinner line kills less and suffers more per attacker.
            direct = men * p["assault_loss"] * math.sqrt(strength)
            armour = tank_crews / TANKS0
            edge = (p["exchange"] * strength ** 0.7 * (1 - fatigue) * (1 - 0.25 * armour))
            ge_hit += direct
            us_hit += direct / edge * luck
            tanks = min(tank_crews, 80 * armour * rng.uniform(0.4, 0.8))
            tank_losses += tanks
            tank_crews -= tanks * 0.5            # half of each lost tank's crew survives to re-crew
            ge_hit += tanks * CREW * 0.5

        us_hit, ge_hit = min(us_hit, us), min(ge_hit, ge)
        us_cas += us_hit
        ge_cas += ge_hit
        us -= us_hit * US_PERMANENT
        ge -= ge_hit * GE_PERMANENT

        us_broken = 1 - us / US0 >= p["us_break"]
        ge_broken = 1 - ge / GE0 >= p["ge_break"]
        if us_broken or ge_broken:
            winner = "Draw" if us_broken and ge_broken else "SS" if us_broken else "US"
            break
    else:
        winner = "Draw"
    return dict(winner=winner, days=day, us_cas=us_cas, ge_cas=ge_cas, tanks=tank_losses,
                apaches=24 - apaches, p=p)


def run(n, seed, fixed=None):
    rng = random.Random(seed)
    return [battle(draw(rng, fixed), rng) for _ in range(n)]


def share(rs, who):
    return sum(r["winner"] == who for r in rs) / len(rs)


def band(xs):
    q = quantiles(xs, n=20)
    return q[1], q[9], q[17]      # 10th, 50th, 90th percentile


def report(rs):
    print(f"US win {share(rs,'US'):.0%} | SS win {share(rs,'SS'):.0%} | draw {share(rs,'Draw'):.0%}\n")
    for who in ("US", "SS"):
        sub = [r for r in rs if r["winner"] == who]
        if len(sub) < 20:
            continue
        print(f"When {who} wins ({len(sub)} runs)      10th pct    median    90th pct")
        rows = [("days", [r["days"] for r in sub]),
                ("US casualties", [r["us_cas"] for r in sub]),
                ("  of which killed", [r["us_cas"] * US_KILLED for r in sub]),
                ("SS casualties", [r["ge_cas"] for r in sub]),
                ("  of which killed", [r["ge_cas"] * GE_KILLED for r in sub]),
                ("SS tanks destroyed", [r["tanks"] for r in sub]),
                ("Apaches lost", [r["apaches"] for r in sub])]
        for name, xs in rows:
            print(f"  {name:<26}" + "".join(f"{v:>11,.0f}" for v in band(xs)))
        print()


def drivers(rs):
    """US win rate in the bottom vs top third of each input."""
    out = []
    for k in PRIORS:
        s = sorted(rs, key=lambda r: r["p"][k])
        t = len(s) // 3
        lo, hi = share(s[:t], "US"), share(s[-t:], "US")
        out.append((abs(hi - lo), k, lo, hi))
    print("What decides it: US win rate when an input is in its low vs high third")
    for _, k, lo, hi in sorted(out, reverse=True)[:7]:
        print(f"  {k:<18} low {lo:>4.0%}   high {hi:>4.0%}")


SCENARIOS = {
    "Fight to the death (both 95%)": {"ge_break": 0.95, "us_break": 0.95},
    "SS fanatical (breaks at 70%)": {"ge_break": 0.70},
    "SS brittle (breaks at 20%)": {"ge_break": 0.20},
    "SS shells only, never assault": {"attack_prob": 0.0},
    "SS assault every day": {"attack_prob": 1.0},
    "No Apaches": {"apache_sorties": 0.0},
    "SS never adapt": {"adapt_max": 0.0},
}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("-n", type=int, default=10_000)
    ap.add_argument("--seed", type=int, default=1944)
    a = ap.parse_args()
    rs = run(a.n, a.seed)
    print(f"BASELINE, {a.n:,} battles")
    report(rs)
    drivers(rs)
    print("\nScenarios                          US win   SS win    draw   median days")
    for name, fixed in SCENARIOS.items():
        s = run(max(a.n // 4, 200), a.seed, fixed)
        print(f"  {name:<32}{share(s,'US'):>7.0%}{share(s,'SS'):>9.0%}{share(s,'Draw'):>8.0%}"
              f"{band([r['days'] for r in s])[1]:>12.0f}")
    print("\nClose-combat exchange ratio (SS losses per US loss)")
    for x in (10, 20, 30, 40, 60, 80):
        s = run(max(a.n // 4, 200), a.seed, {"exchange": x})
        print(f"  {x:>3}:1   US win {share(s,'US'):>4.0%}")


if __name__ == "__main__":
    main()
