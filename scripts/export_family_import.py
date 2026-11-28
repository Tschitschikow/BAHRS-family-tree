import argparse
import datetime
import json
import posixpath
import re
import uuid
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

NS = {
    "main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "office_rel": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "package_rel": "http://schemas.openxmlformats.org/package/2006/relationships",
}
PERSON_FIELDS = (
    "id", "display_name", "family_name", "given_name", "sex", "maiden_name",
    "birth_date", "death_date", "profession", "birth_place", "death_place",
    "birth_date_estimated", "death_date_estimated",
)
RELATION_FIELDS = ("id", "person_id", "related_person_id", "relationship_type")
PARENT_TYPES = {"hasMother", "hasFather", "ist Elternteil von", "ist Kind von"}
CURRENT_PARTNER_TYPES = {"hasHusband", "hasWife", "hasPartner", "ist verheiratet mit"}
FORMER_PARTNER_TYPES = {"hasExHusband", "hasExWife", "hasExPartner", "ist geschieden von"}


def column_number(cell_ref: str) -> int:
    letters = re.match(r"[A-Z]+", cell_ref)
    if not letters:
        raise ValueError(f"Invalid Excel cell reference: {cell_ref}")
    number = 0
    for char in letters.group(0):
        number = number * 26 + ord(char) - 64
    return number


def read_cell(cell: ET.Element, shared_strings: list[str]) -> str:
    cell_type = cell.attrib.get("t", "n")
    if cell_type == "inlineStr":
        return "".join(text.text or "" for text in cell.findall(".//main:t", NS)).strip()
    value = cell.find("main:v", NS)
    raw = value.text if value is not None else ""
    if cell_type == "s" and raw:
        return shared_strings[int(raw)].strip()
    return raw.strip()


def worksheet_paths(archive: zipfile.ZipFile) -> dict[str, str]:
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    targets = {item.attrib["Id"]: item.attrib["Target"] for item in relationships}
    result = {}
    for sheet in workbook.findall("main:sheets/main:sheet", NS):
        target = targets[sheet.attrib[f"{{{NS['office_rel']}}}id"]]
        if target.startswith("/"):
            target = target.lstrip("/")
        else:
            target = posixpath.normpath(posixpath.join("xl", target))
        result[sheet.attrib["name"]] = target
    return result


def read_sheet(archive: zipfile.ZipFile, path: str, shared_strings: list[str], max_columns: int | None = None):
    root = ET.fromstring(archive.read(path))
    rows = root.findall(".//main:sheetData/main:row", NS)
    if not rows:
        raise ValueError(f"Worksheet is empty: {path}")

    def row_values(row: ET.Element) -> dict[int, str]:
        values = {}
        for cell in row.findall("main:c", NS):
            column = column_number(cell.attrib["r"])
            if max_columns is None or column <= max_columns:
                values[column] = read_cell(cell, shared_strings)
        return values

    header_cells = row_values(rows[0])
    last_column = min(max(header_cells, default=0), max_columns) if max_columns else max(header_cells, default=0)
    headers = [header_cells.get(index, "") for index in range(1, last_column + 1)]
    records = []
    for row in rows[1:]:
        cells = row_values(row)
        record = {headers[index - 1]: cells.get(index, "") for index in range(1, len(headers) + 1)}
        if any(value for value in record.values()):
            records.append(record)
    return headers, records


def sql_text(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def sql_json(value: dict) -> str:
    return sql_text(json.dumps(value, ensure_ascii=False, separators=(",", ":"))) + "::jsonb"


def sql_nullable_text(value: str) -> str:
    return sql_text(value) if value else "null"


def sql_boolean(value: bool | None) -> str:
    if value is None:
        return "null"
    return "true" if value else "false"


def estimated_flag(value: str, field: str):
    if value == "":
        return None
    if value in ("1", "true", "TRUE"):
        return True
    if value in ("0", "false", "FALSE"):
        return False
    raise ValueError(f"Unexpected boolean marker in {field}: {value!r}")


def build_import(workbook_path: Path, network_id: uuid.UUID) -> tuple[str, dict]:
    with zipfile.ZipFile(workbook_path) as archive:
        paths = worksheet_paths(archive)
        missing_sheets = {"persons", "relationships"} - paths.keys()
        if missing_sheets:
            raise ValueError(f"Missing worksheets: {', '.join(sorted(missing_sheets))}")
        shared_strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            shared_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            shared_strings = [
                "".join(text.text or "" for text in item.findall(".//main:t", NS)).strip()
                for item in shared_root.findall("main:si", NS)
            ]
        person_headers, persons = read_sheet(archive, paths["persons"], shared_strings)
        relation_headers, relations = read_sheet(archive, paths["relationships"], shared_strings, max_columns=4)

    if person_headers != list(PERSON_FIELDS):
        raise ValueError(f"Unexpected persons headers: {person_headers}")
    if relation_headers != list(RELATION_FIELDS):
        raise ValueError(f"Unexpected relationships columns A-D: {relation_headers}")

    ids = [person["id"] for person in persons]
    if any(not identifier for identifier in ids):
        raise ValueError("Every person row must have an id")
    if len(set(ids)) != len(ids):
        raise ValueError("Duplicate person ids found")
    if any(not person["display_name"] for person in persons):
        raise ValueError("Every person row must have a display_name")
    person_uuids = {
        person_id: uuid.uuid5(network_id, f"person:{person_id}")
        for person_id in ids
    }

    node_rows = []
    for person in persons:
        for field in ("birth_date", "death_date"):
            if person[field]:
                try:
                    datetime.date.fromisoformat(person[field])
                except ValueError as error:
                    raise ValueError(f"Invalid {field} for person id {person['id']}") from error
        birth_estimated = estimated_flag(person["birth_date_estimated"], "birth_date_estimated")
        death_estimated = estimated_flag(person["death_date_estimated"], "death_date_estimated")
        node_rows.append(
            "(" + ", ".join((
                sql_text(str(person_uuids[person["id"]])) + "::uuid",
                sql_text(str(network_id)) + "::uuid",
                sql_text(person["display_name"]),
                sql_text("Person"),
                sql_nullable_text(person["id"]),
                sql_nullable_text(person["family_name"]),
                sql_nullable_text(person["given_name"]),
                sql_nullable_text(person["sex"]),
                sql_nullable_text(person["maiden_name"]),
                sql_nullable_text(person["birth_date"]) + "::date",
                sql_nullable_text(person["death_date"]) + "::date",
                sql_nullable_text(person["profession"]),
                sql_nullable_text(person["birth_place"]),
                sql_nullable_text(person["death_place"]),
                sql_boolean(birth_estimated),
                sql_boolean(death_estimated),
                "'{}'::jsonb",
                "'{}'::jsonb",
            )) + ")"
        )

    relation_ids = [relation["id"] for relation in relations]
    if any(not identifier for identifier in relation_ids):
        raise ValueError("Every relationship row in columns A-D must have an id")
    if len(set(relation_ids)) != len(relation_ids):
        raise ValueError("Duplicate relationship ids found in columns A-D")

    partner_groups = defaultdict(list)
    edge_rows = []
    relation_types = Counter()
    for relation in relations:
        person_id = relation["person_id"]
        related_id = relation["related_person_id"]
        relation_type = relation["relationship_type"]
        relation_types[relation_type] += 1
        if not person_id or not related_id or not relation_type:
            raise ValueError("Relationship columns A-D may not contain blanks")
        if person_id not in person_uuids or related_id not in person_uuids:
            raise ValueError(f"Relationship {relation['id']} references an unknown person id")
        if person_id == related_id:
            raise ValueError(f"Relationship {relation['id']} references the same person twice")

        if relation_type in PARENT_TYPES:
            if relation_type == "ist Elternteil von":
                source_id, target_id = person_id, related_id
                edge_type = relation_type
            elif relation_type == "ist Kind von":
                source_id, target_id = person_id, related_id
                edge_type = relation_type
            else:
                source_id, target_id = related_id, person_id
                edge_type = "ist Elternteil von"
            edge_id = uuid.uuid5(network_id, f"parent:{relation['id']}")
            properties = {"source_relationship": dict(relation)}
            edge_rows.append((edge_id, source_id, target_id, edge_type, properties))
        elif relation_type in CURRENT_PARTNER_TYPES | FORMER_PARTNER_TYPES:
            category = "current" if relation_type in CURRENT_PARTNER_TYPES else "former"
            pair = tuple(sorted((person_id, related_id)))
            partner_groups[(category, pair)].append(dict(relation))
        else:
            raise ValueError(f"Unsupported relationship type: {relation_type}")

    for (category, pair), source_rows in partner_groups.items():
        relation_type = "Ehepartner" if category == "current" else "Ehemaliger Ehepartner"
        edge_id = uuid.uuid5(network_id, f"partner:{category}:{pair[0]}:{pair[1]}")
        properties = {"source_relationships": source_rows}
        edge_rows.append((edge_id, pair[0], pair[1], relation_type, properties))

    edge_values = []
    for edge_id, source_id, target_id, relation_type, properties in edge_rows:
        edge_values.append(
            "(" + ", ".join((
                sql_text(str(edge_id)) + "::uuid",
                sql_text(str(network_id)) + "::uuid",
                sql_text(str(person_uuids[source_id])) + "::uuid",
                sql_text(str(person_uuids[target_id])) + "::uuid",
                sql_text(relation_type),
                sql_json(properties),
            )) + ")"
        )

    sql = [
        "begin;",
        "insert into public.nodes (id, network_id, display_name, node_type, excel_id, family_name, given_name, sex, maiden_name, birth_date, death_date, profession, birth_place, death_place, birth_date_estimated, death_date_estimated, extra_properties, position) values",
    ]
    sql.append(",\n".join(node_rows))
    sql.append(
        "on conflict (id) do update set display_name = excluded.display_name, node_type = excluded.node_type, excel_id = excluded.excel_id, family_name = excluded.family_name, given_name = excluded.given_name, sex = excluded.sex, maiden_name = excluded.maiden_name, birth_date = excluded.birth_date, death_date = excluded.death_date, profession = excluded.profession, birth_place = excluded.birth_place, death_place = excluded.death_place, birth_date_estimated = excluded.birth_date_estimated, death_date_estimated = excluded.death_date_estimated;"
    )
    sql.append("insert into public.edges (id, network_id, source_id, target_id, relation_type, properties) values")
    sql.append(",\n".join(edge_values))
    sql.append("on conflict (id) do update set relation_type = excluded.relation_type, properties = excluded.properties;")
    sql.append("commit;")

    stats = {
        "persons": len(persons),
        "relationships_used_from_A_to_D": len(relations),
        "edges_after_partner_deduplication": len(edge_rows),
        "relationship_type_counts": dict(sorted(relation_types.items())),
        "network_id": str(network_id),
    }
    return "\n".join(sql), stats


def main() -> None:
    parser = argparse.ArgumentParser(description="Export persons and relationships sheets to a Supabase SQL transaction.")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--network-id", type=uuid.UUID, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    sql, stats = build_import(args.input, args.network_id)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(sql, encoding="utf-8")
    stats["output_bytes"] = args.output.stat().st_size
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()