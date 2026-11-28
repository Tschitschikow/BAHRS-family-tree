"""Fiktive Beispieldaten. Zum Zurücksetzen netzwerk.db löschen und Server neu starten."""
import json
import sqlite3


def _insert(con: sqlite3.Connection, name: str, kind: str, nodes: dict, edges: list) -> None:
    pid = con.execute("INSERT INTO projects(name, kind) VALUES (?, ?)", (name, kind)).lastrowid
    ids = {}
    for key, (label, ntype, props) in nodes.items():
        ids[key] = con.execute(
            "INSERT INTO nodes(project_id, label, type, props) VALUES (?, ?, ?, ?)",
            (pid, label, ntype, json.dumps(props)),
        ).lastrowid
    for src, etype, tgt in edges:
        con.execute(
            "INSERT INTO edges(project_id, source, target, type, props) VALUES (?, ?, ?, ?, '{}')",
            (pid, ids[src], ids[tgt], etype),
        )


def seed(con: sqlite3.Connection) -> None:
    def p(g, born, died=None, place=""):
        return {"geschlecht": g, "geboren": born, "gestorben": died, "geburtsort": place}

    family = {
        "heinrich": ("Heinrich Weber", "Person", p("m", 1921, 1998, "Stuttgart")),
        "anna": ("Anna Weber, geb. Schmidt", "Person", p("w", 1925, 2010, "Esslingen")),
        "karl": ("Karl Brandt", "Person", p("m", 1923, 2001, "Ulm")),
        "elisabeth": ("Elisabeth Brandt", "Person", p("w", 1927, 2015, "Ulm")),
        "thomas": ("Thomas Weber", "Person", p("m", 1950, None, "Stuttgart")),
        "maria": ("Maria Weber, geb. Brandt", "Person", p("w", 1953, None, "Ulm")),
        "klaus": ("Klaus Weber", "Person", p("m", 1955, None, "Stuttgart")),
        "petra": ("Petra Weber", "Person", p("w", 1958, None, "Heilbronn")),
        "julia": ("Julia Koch, geb. Weber", "Person", p("w", 1978, None, "Stuttgart")),
        "daniel": ("Daniel Koch", "Person", p("m", 1977, None, "Karlsruhe")),
        "michael": ("Michael Weber", "Person", p("m", 1981, None, "Stuttgart")),
        "sarah": ("Sarah Weber", "Person", p("w", 1985, None, "Ludwigsburg")),
        "lena": ("Lena Koch", "Person", p("w", 2008, None, "Karlsruhe")),
        "paul": ("Paul Koch", "Person", p("m", 2011, None, "Karlsruhe")),
    }
    family_edges = [
        ("heinrich", "verheiratet", "anna"),
        ("karl", "verheiratet", "elisabeth"),
        ("thomas", "verheiratet", "maria"),
        ("klaus", "verheiratet", "petra"),
        ("julia", "verheiratet", "daniel"),
        *[(par, "Elternteil von", ch) for par in ("heinrich", "anna") for ch in ("thomas", "klaus")],
        *[(par, "Elternteil von", "maria") for par in ("karl", "elisabeth")],
        *[(par, "Elternteil von", ch) for par in ("thomas", "maria") for ch in ("julia", "michael")],
        *[(par, "Elternteil von", "sarah") for par in ("klaus", "petra")],
        *[(par, "Elternteil von", ch) for par in ("julia", "daniel") for ch in ("lena", "paul")],
    ]
    _insert(con, "Familie Weber (Beispiel)", "family", family, family_edges)

    def s(rolle, org, einfluss, interesse, haltung):
        return {"rolle": rolle, "organisation": org, "einfluss": einfluss, "interesse": interesse, "haltung": haltung}

    org = {"kategorie": "intern"}
    ext = {"kategorie": "extern"}
    stakeholders = {
        "gl": ("Geschäftsleitung", "Organisation", org),
        "dev": ("Entwicklung", "Organisation", org),
        "ek": ("Einkauf", "Organisation", org),
        "br": ("Betriebsrat", "Organisation", org),
        "kunde": ("AutoCorp (Kunde)", "Organisation", ext),
        "lief": ("TechParts (Lieferant)", "Organisation", ext),
        "eva": ("Dr. Eva Hartmann", "Person", s("Bereichsleiterin", "Geschäftsleitung", 5, 3, "unterstützend")),
        "ralf": ("Dr. Ralf Schulz", "Person", s("CFO", "Geschäftsleitung", 5, 2, "neutral")),
        "markus": ("Markus Lang", "Person", s("Projektleiter", "Entwicklung", 3, 5, "unterstützend")),
        "lisa": ("Lisa Neumann", "Person", s("Entwicklerin", "Entwicklung", 2, 5, "unterstützend")),
        "sabine": ("Sabine Ritter", "Person", s("Leitung Einkauf", "Einkauf", 4, 2, "kritisch")),
        "joerg": ("Jörg Fischer", "Person", s("Betriebsratsvorsitz", "Betriebsrat", 4, 4, "kritisch")),
        "frank": ("Frank Meier", "Person", s("Key Account", "AutoCorp", 4, 4, "neutral")),
        "tim": ("Tim Berger", "Person", s("Vertrieb", "TechParts", 2, 3, "neutral")),
    }
    stakeholder_edges = [
        ("eva", "gehört zu", "gl"),
        ("ralf", "gehört zu", "gl"),
        ("markus", "gehört zu", "dev"),
        ("lisa", "gehört zu", "dev"),
        ("sabine", "gehört zu", "ek"),
        ("joerg", "gehört zu", "br"),
        ("frank", "gehört zu", "kunde"),
        ("tim", "gehört zu", "lief"),
        ("markus", "berichtet an", "eva"),
        ("lisa", "berichtet an", "markus"),
        ("ralf", "beeinflusst", "eva"),
        ("joerg", "beeinflusst", "eva"),
        ("sabine", "beeinflusst", "ralf"),
        ("frank", "beeinflusst", "eva"),
        ("markus", "arbeitet mit", "sabine"),
        ("lisa", "arbeitet mit", "tim"),
        ("joerg", "Konflikt", "markus"),
        ("sabine", "Konflikt", "tim"),
    ]
    _insert(con, "Projekt Phoenix – Stakeholder (Beispiel)", "stakeholder", stakeholders, stakeholder_edges)
