# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Serve the session's connection over Quack, restricted to read-only queries.

Moved from `docker/quack-server/app/quack.py`. Quack hands every client the full
SQL surface of the server. Two guards:

1. DuckDB itself: the HTTP file systems are switched off (no reads of
   arbitrary URLs), extension installs and autoloads are off, and the
   configuration is locked. External access stays on: datarecord's SQL reads Python objects by
   name, which DuckDB only resolves with it on, and revisions register after
   this lockdown. Reads of the bucket go through the S3 file system, with the
   session's credential. The local file system stays on too: DuckDB needs it
   for temp files.
2. The authorization callback, which works on the parsed query:

   - it must parse as SELECT statements only (no DDL, DML, COPY, ATTACH, SET,
     PRAGMA), bar the bare transaction statements the client wraps every query in,
   - table functions are limited to the catalog ones the Quack client calls when
     it attaches, plus a few that only make rows (range, unnest), which shuts out
     read_csv/read_parquet/read_text/glob/query/duckdb_settings/duckdb_secrets/
     quack_* and friends,
   - no call, anywhere in the query and however it's qualified or cased, to a
     function that reveals the server: its settings (current_setting), its
     environment (getenv), its secrets, Quack's own functions,
   - table names can't be file paths or URLs (replacement scans like `FROM 'x.csv'`),
   - table references name no catalog but the session's and no schema main,
     pg_catalog or information_schema. One without a catalog names no database
     in the schema's place (`manta.revisions` reads `manta.main`) and none of
     DuckDB's built-in views and tables (pg_settings, sqlite_master, ...), so
     neither can a CTE. Both lists are read when the guard is installed.

Every name is read from json_serialize_sql's parse of the query, not its text.

Treat this as a proof-of-concept guard, not an audited security boundary.
"""

from __future__ import annotations

import duckdb

AUTHORIZE_MACRO = "manta_authorize"

CATALOG_TABLE_FUNCTIONS = (
    "duckdb_columns",
    "duckdb_databases",
    "duckdb_schemas",
    "duckdb_tables",
    "duckdb_views",
)

ROW_TABLE_FUNCTIONS = ("generate_series", "range", "unnest")

DENIED_FUNCTIONS = (
    "current_setting",
    "getenv",
    "duckdb_secrets",
    "which_secret",
    "duckdb_settings",
    "json_execute_serialized_sql",
    "query",
    "query_table",
    AUTHORIZE_MACRO,
)

QUACK_PREFIX = "quack_"

SYSTEM_SCHEMAS = ("information_schema", "main", "pg_catalog")

_TABLE_FUNCTION_NAME = (
    r'"type":"TABLE_FUNCTION","alias":"(?:[^"\\]|\\.)*","sample":null,'
    r'[^{]*"function":\{[^{}]*"function_name":"([^"]+)"'
)

_NAME = r'"((?:[^"\\]|\\.)*)"'

_FUNCTION_NAME = r'"function_name":' + _NAME

_CATALOG_NAME = r'"catalog_name":' + _NAME

_SCHEMA_NAME = r'"schema_name":' + _NAME

_BASE_TABLE = (
    rf'"schema_name":{_NAME},"table_name":{_NAME},'
    rf'"column_name_alias":\[(?:"(?:[^"\\]|\\.)*",?)*\],"catalog_name":{_NAME}'
)

TRANSACTION_STATEMENTS = ("BEGIN TRANSACTION", "COMMIT", "ROLLBACK")

DISABLED_FILESYSTEMS = ("HTTPFileSystem", "HuggingFaceFileSystem")

EXTENSIONS = ("quack", "httpfs", "json")


def _sql_string(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _sql_list(values: tuple[str, ...]) -> str:
    return ", ".join(_sql_string(value) for value in values)


def _names(con: duckdb.DuckDBPyConnection, query: str) -> tuple[str, ...]:
    return tuple(sorted(name for (name,) in con.execute(query).fetchall()))


def install_authorization(con: duckdb.DuckDBPyConnection, catalog: str) -> None:
    allowed = _sql_list(CATALOG_TABLE_FUNCTIONS + ROW_TABLE_FUNCTIONS)
    denied = _sql_list(DENIED_FUNCTIONS)
    transactions = _sql_list(TRANSACTION_STATEMENTS)
    admitted_catalogs = _sql_list(("", catalog.lower()))
    system_schemas = _sql_list(SYSTEM_SCHEMAS)
    databases = _sql_list(_names(con, "SELECT lower(database_name) FROM duckdb_databases()"))
    builtin_relations = _sql_list(
        _names(
            con,
            "SELECT lower(view_name) FROM duckdb_views() WHERE internal "
            "UNION SELECT lower(table_name) FROM duckdb_tables() WHERE internal",
        )
    )
    con.execute(f"""
        CREATE OR REPLACE MACRO {AUTHORIZE_MACRO}(sid, query) AS (
            upper(trim(query::VARCHAR)) IN ({transactions})
        ) OR (
            WITH parsed AS (SELECT json_serialize_sql(query::VARCHAR) AS j),
            extracted AS (
                SELECT
                    j,
                    len(regexp_extract_all(j, '"type":"TABLE_FUNCTION"')) AS n,
                    regexp_extract_all(j, {_sql_string(_TABLE_FUNCTION_NAME)}, 1) AS names,
                    list_transform(
                        regexp_extract_all(j, {_sql_string(_FUNCTION_NAME)}, 1),
                        lambda f: lower(f)
                    ) AS calls,
                    list_transform(
                        regexp_extract_all(j, {_sql_string(_CATALOG_NAME)}, 1),
                        lambda c: lower(c)
                    ) AS catalogs,
                    list_transform(
                        regexp_extract_all(j, {_sql_string(_SCHEMA_NAME)}, 1),
                        lambda s: lower(s)
                    ) AS schemas,
                    len(regexp_extract_all(j, '"type":"BASE_TABLE"')) AS n_tables,
                    list_transform(
                        regexp_extract_all(j, {_sql_string(_BASE_TABLE)}, 1),
                        lambda s: lower(s)
                    ) AS table_schemas,
                    list_transform(
                        regexp_extract_all(j, {_sql_string(_BASE_TABLE)}, 2),
                        lambda t: lower(t)
                    ) AS tables,
                    regexp_extract_all(j, {_sql_string(_BASE_TABLE)}, 3) AS table_catalogs
                FROM parsed
            )
            SELECT
                NOT coalesce(json_extract_string(j, '$.error')::BOOLEAN, true)
                AND coalesce(json_array_length(j, '$.statements'), 0) > 0
                AND n = len(names)
                AND list_bool_and(
                    list_transform(names, lambda f: lower(f) IN ({allowed}))
                ) IS NOT FALSE
                AND NOT list_has_any(calls, [{denied}])
                AND NOT list_bool_or(
                    list_transform(calls, lambda f: starts_with(f, {_sql_string(QUACK_PREFIX)}))
                ) IS TRUE
                AND NOT regexp_matches(j, '"table_name":"[^"]*[./:\\\\][^"]*"')
                AND list_bool_and(
                    list_transform(catalogs, lambda c: c IN ({admitted_catalogs}))
                ) IS NOT FALSE
                AND NOT list_has_any(schemas, [{system_schemas}])
                AND n_tables = len(tables)
                AND NOT list_has_any(
                    list_filter(tables, lambda t, i: table_catalogs[i] = ''), [{builtin_relations}]
                )
                AND NOT list_has_any(
                    list_filter(table_schemas, lambda s, i: table_catalogs[i] = ''), [{databases}]
                )
            FROM extracted
        )
    """)


def serve(con: duckdb.DuckDBPyConnection, catalog: str, host: str, port: int, token: str) -> str:
    for extension in EXTENSIONS:
        con.load_extension(extension)
    con.execute("SET GLOBAL enable_http_metadata_cache = true")
    con.execute("SET GLOBAL parquet_metadata_cache = true")
    install_authorization(con, catalog)
    con.execute(f"SET GLOBAL quack_authorization_function = '{AUTHORIZE_MACRO}'")
    con.execute("SET autoinstall_known_extensions = false")
    con.execute("SET autoload_known_extensions = false")
    con.execute("SET disabled_filesystems = ?", [",".join(DISABLED_FILESYSTEMS)])
    uri = f"quack:{host}:{port}"
    con.execute(
        "CALL quack_serve(?, token = ?, allow_other_hostname = true, disable_ssl = true)",
        [uri, token],
    )
    con.execute("SET lock_configuration = true")
    return uri


def stop(con: duckdb.DuckDBPyConnection, uri: str) -> None:
    con.execute("CALL quack_stop(?)", [uri])
