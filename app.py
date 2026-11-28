import json
import sqlite3
from contextlib import asynccontextmanager, closing
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from seed import seed

BASE = Path(__file__).parent
DB = BASE / "netzwerk.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects(
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS nodes(
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    type TEXT NOT NULL,
    props TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS edges(
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    target INTEGER NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    props TEXT NOT NULL DEFAULT '{}'
);
"""

PropValue = str | int | float | bool | None


class NodeIn(BaseModel):
    label: str = Field(min_length=1, max_length=200)
    type: str = Field(min_length=1, max_length=50)
    props: dict[str, PropValue] = {}


class EdgeIn(BaseModel):
    source: int
    target: int
    type: str = Field(min_length=1, max_length=50)
    props: dict[str, PropValue] = {}


class EdgeUpdate(BaseModel):
    type: str = Field(min_length=1, max_length=50)
    props: dict[str, PropValue] = {}


def connect() -> sqlite3.Connection:
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


@asynccontextmanager
async def lifespan(_: FastAPI):
    with closing(connect()) as con, con:
        con.executescript(SCHEMA)
        if con.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 0:
            seed(con)
    yield


app = FastAPI(title="Netzwerk-Viz", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


def node_dict(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "label": r["label"], "type": r["type"], "props": json.loads(r["props"])}


def edge_dict(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "source": r["source"],
        "target": r["target"],
        "type": r["type"],
        "props": json.loads(r["props"]),
    }


def project_of(con: sqlite3.Connection, table: str, row_id: int) -> int:
    row = con.execute(f"SELECT project_id FROM {table} WHERE id = ?", (row_id,)).fetchone()
    if row is None:
        raise HTTPException(404, f"{table[:-1]} {row_id} nicht gefunden")
    return row["project_id"]


@app.get("/")
def index():
    return FileResponse(BASE / "static" / "index.html")


@app.get("/api/projects")
def list_projects():
    with closing(connect()) as con:
        return [dict(r) for r in con.execute("SELECT id, name, kind FROM projects ORDER BY id")]


@app.get("/api/projects/{pid}/graph")
def get_graph(pid: int):
    with closing(connect()) as con:
        project = con.execute("SELECT id, name, kind FROM projects WHERE id = ?", (pid,)).fetchone()
        if project is None:
            raise HTTPException(404, "Projekt nicht gefunden")
        nodes = con.execute("SELECT * FROM nodes WHERE project_id = ?", (pid,)).fetchall()
        edges = con.execute("SELECT * FROM edges WHERE project_id = ?", (pid,)).fetchall()
        return {
            "project": dict(project),
            "nodes": [node_dict(n) for n in nodes],
            "edges": [edge_dict(e) for e in edges],
        }


@app.post("/api/projects/{pid}/nodes")
def create_node(pid: int, body: NodeIn):
    with closing(connect()) as con, con:
        if con.execute("SELECT 1 FROM projects WHERE id = ?", (pid,)).fetchone() is None:
            raise HTTPException(404, "Projekt nicht gefunden")
        cur = con.execute(
            "INSERT INTO nodes(project_id, label, type, props) VALUES (?, ?, ?, ?)",
            (pid, body.label, body.type, json.dumps(body.props)),
        )
        return node_dict(con.execute("SELECT * FROM nodes WHERE id = ?", (cur.lastrowid,)).fetchone())


@app.put("/api/nodes/{nid}")
def update_node(nid: int, body: NodeIn):
    with closing(connect()) as con, con:
        project_of(con, "nodes", nid)
        con.execute(
            "UPDATE nodes SET label = ?, type = ?, props = ? WHERE id = ?",
            (body.label, body.type, json.dumps(body.props), nid),
        )
        return node_dict(con.execute("SELECT * FROM nodes WHERE id = ?", (nid,)).fetchone())


@app.delete("/api/nodes/{nid}")
def delete_node(nid: int):
    with closing(connect()) as con, con:
        project_of(con, "nodes", nid)
        con.execute("DELETE FROM nodes WHERE id = ?", (nid,))
        return {"ok": True}


@app.post("/api/projects/{pid}/edges")
def create_edge(pid: int, body: EdgeIn):
    with closing(connect()) as con, con:
        if project_of(con, "nodes", body.source) != pid or project_of(con, "nodes", body.target) != pid:
            raise HTTPException(400, "Knoten gehören nicht zu diesem Projekt")
        cur = con.execute(
            "INSERT INTO edges(project_id, source, target, type, props) VALUES (?, ?, ?, ?, ?)",
            (pid, body.source, body.target, body.type, json.dumps(body.props)),
        )
        return edge_dict(con.execute("SELECT * FROM edges WHERE id = ?", (cur.lastrowid,)).fetchone())


@app.put("/api/edges/{eid}")
def update_edge(eid: int, body: EdgeUpdate):
    with closing(connect()) as con, con:
        project_of(con, "edges", eid)
        con.execute(
            "UPDATE edges SET type = ?, props = ? WHERE id = ?",
            (body.type, json.dumps(body.props), eid),
        )
        return edge_dict(con.execute("SELECT * FROM edges WHERE id = ?", (eid,)).fetchone())


@app.delete("/api/edges/{eid}")
def delete_edge(eid: int):
    with closing(connect()) as con, con:
        project_of(con, "edges", eid)
        con.execute("DELETE FROM edges WHERE id = ?", (eid,))
        return {"ok": True}
