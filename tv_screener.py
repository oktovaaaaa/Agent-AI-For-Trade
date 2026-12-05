"""Modul internal pengganti `tradingview-screener` (mandiri tanpa dependensi PyPI eksternal).

Menyediakan class `Query`, `Column`, `col`, `And`, dan `Or` dengan struktur payload JSON,
filter instrumen saham murni (tanpa waran/ETF), dan output DataFrame yang 100% identik.
"""
from __future__ import annotations

import copy
from typing import Any, Iterable, Optional

import pandas as pd
import requests

__all__ = ["And", "Column", "Or", "Query", "col"]

DEFAULT_RANGE = [0, 50]
SCANNER_URL = "https://scanner.tradingview.com/{market}/scan"

HEADERS = {
    "authority": "scanner.tradingview.com",
    "accept": "text/plain, */*; q=0.01",
    "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
    "user-agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "origin": "https://www.tradingview.com",
    "referer": "https://www.tradingview.com/",
    "accept-language": "en-US,en;q=0.9",
}

DEFAULT_STOCKS_QUERY: dict[str, Any] = {
    "markets": [],
    "symbols": {},
    "options": {"lang": "en"},
    "columns": ["name", "close", "volume", "market_cap_basic"],
    "filter": [{"left": "is_primary", "operation": "equal", "right": True}],
    "filter2": {
        "operator": "and",
        "operands": [
            {
                "operation": {
                    "operator": "or",
                    "operands": [
                        {
                            "operation": {
                                "operator": "and",
                                "operands": [
                                    {"expression": {"left": "type", "operation": "equal", "right": "stock"}},
                                    {"expression": {"left": "typespecs", "operation": "has", "right": ["common"]}},
                                ],
                            }
                        },
                        {
                            "operation": {
                                "operator": "and",
                                "operands": [
                                    {"expression": {"left": "type", "operation": "equal", "right": "stock"}},
                                    {"expression": {"left": "typespecs", "operation": "has", "right": ["preferred"]}},
                                ],
                            }
                        },
                        {
                            "operation": {
                                "operator": "and",
                                "operands": [
                                    {"expression": {"left": "type", "operation": "equal", "right": "dr"}},
                                ],
                            }
                        },
                        {
                            "operation": {
                                "operator": "and",
                                "operands": [
                                    {"expression": {"left": "type", "operation": "equal", "right": "fund"}},
                                    {
                                        "expression": {
                                            "left": "typespecs",
                                            "operation": "has_none_of",
                                            "right": ["etf", "mutual", "closedend"],
                                        }
                                    },
                                ],
                            }
                        },
                    ],
                }
            },
            {"expression": {"left": "typespecs", "operation": "has_none_of", "right": ["pre-ipo"]}},
        ],
    },
    "sort": {"sortBy": "market_cap_basic", "sortOrder": "desc"},
    "range": DEFAULT_RANGE.copy(),
    "ignore_unknown_fields": False,
}


class Column:
    """Representasi kolom pada screener TradingView untuk operasi filter dan seleksi."""

    def __init__(self, name: str) -> None:
        self.name = name

    @staticmethod
    def _extract_name(obj: Any) -> Any:
        return obj.name if isinstance(obj, Column) else obj

    def __gt__(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "greater", "right": self._extract_name(other)}

    def __ge__(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "egreater", "right": self._extract_name(other)}

    def __lt__(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "less", "right": self._extract_name(other)}

    def __le__(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "eless", "right": self._extract_name(other)}

    def __eq__(self, other: Any) -> dict[str, Any]:  # type: ignore[override]
        return {"left": self.name, "operation": "equal", "right": self._extract_name(other)}

    def __ne__(self, other: Any) -> dict[str, Any]:  # type: ignore[override]
        return {"left": self.name, "operation": "nequal", "right": self._extract_name(other)}

    def crosses(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "crosses", "right": self._extract_name(other)}

    def crosses_above(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "crosses_above", "right": self._extract_name(other)}

    def crosses_below(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "crosses_below", "right": self._extract_name(other)}

    def between(self, left: Any, right: Any) -> dict[str, Any]:
        return {
            "left": self.name,
            "operation": "in_range",
            "right": [self._extract_name(left), self._extract_name(right)],
        }

    def not_between(self, left: Any, right: Any) -> dict[str, Any]:
        return {
            "left": self.name,
            "operation": "not_in_range",
            "right": [self._extract_name(left), self._extract_name(right)],
        }

    def isin(self, values: Iterable[Any]) -> dict[str, Any]:
        return {"left": self.name, "operation": "in_range", "right": list(values)}

    def not_in(self, values: Iterable[Any]) -> dict[str, Any]:
        return {"left": self.name, "operation": "not_in_range", "right": list(values)}

    def has(self, values: str | list[str]) -> dict[str, Any]:
        return {"left": self.name, "operation": "has", "right": values}

    def has_none_of(self, values: str | list[str]) -> dict[str, Any]:
        return {"left": self.name, "operation": "has_none_of", "right": values}

    def above_pct(self, column: Column | str, pct: float) -> dict[str, Any]:
        return {
            "left": self.name,
            "operation": "above%",
            "right": [self._extract_name(column), pct],
        }

    def below_pct(self, column: Column | str, pct: float) -> dict[str, Any]:
        return {
            "left": self.name,
            "operation": "below%",
            "right": [self._extract_name(column), pct],
        }

    def between_pct(
        self, column: Column | str, pct1: float, pct2: Optional[float] = None
    ) -> dict[str, Any]:
        return {
            "left": self.name,
            "operation": "in_range%",
            "right": [self._extract_name(column), pct1, pct2],
        }

    def not_between_pct(
        self, column: Column | str, pct1: float, pct2: Optional[float] = None
    ) -> dict[str, Any]:
        return {
            "left": self.name,
            "operation": "not_in_range%",
            "right": [self._extract_name(column), pct1, pct2],
        }

    def like(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "match", "right": self._extract_name(other)}

    def not_like(self, other: Any) -> dict[str, Any]:
        return {"left": self.name, "operation": "nmatch", "right": self._extract_name(other)}

    def empty(self) -> dict[str, Any]:
        return {"left": self.name, "operation": "empty", "right": None}

    def not_empty(self) -> dict[str, Any]:
        return {"left": self.name, "operation": "nempty", "right": None}

    def __repr__(self) -> str:
        return f"<Column({self.name!r})>"


col = Column


def _chain_logical(expressions: tuple[dict[str, Any], ...], operator: str) -> dict[str, Any]:
    operands = [{"expression": expr} if "left" in expr else expr for expr in expressions]
    return {"operation": {"operator": operator, "operands": operands}}


def And(*expressions: dict[str, Any]) -> dict[str, Any]:
    return _chain_logical(expressions, operator="and")


def Or(*expressions: dict[str, Any]) -> dict[str, Any]:
    return _chain_logical(expressions, operator="or")


class Query:
    """Query builder untuk endpoint scanner TradingView."""

    def __init__(self, market: str = "america") -> None:
        self.query: dict[str, Any] = copy.deepcopy(DEFAULT_STOCKS_QUERY)
        self.query["markets"] = [market]
        self.url: str = SCANNER_URL.format(market=market)

    def select(self, *columns: Column | str) -> Query:
        self.query["columns"] = [
            c.name if isinstance(c, Column) else str(c) for c in columns
        ]
        return self

    def where(self, *expressions: dict[str, Any]) -> Query:
        self.query["filter"] = list(expressions)
        return self

    def where2(self, operation: dict[str, Any]) -> Query:
        self.query["filter2"] = operation["operation"]
        return self

    def order_by(
        self, column: Column | str, ascending: bool = True, nulls_first: bool = False
    ) -> Query:
        self.query["sort"] = {
            "sortBy": column.name if isinstance(column, Column) else column,
            "sortOrder": "asc" if ascending else "desc",
            "nullsFirst": nulls_first,
        }
        return self

    def limit(self, limit: int) -> Query:
        self.query.setdefault("range", DEFAULT_RANGE.copy())[1] = limit
        return self

    def offset(self, offset: int) -> Query:
        self.query.setdefault("range", DEFAULT_RANGE.copy())[0] = offset
        return self

    def set_markets(self, *markets: str) -> Query:
        if len(markets) == 1:
            market = markets[0]
            self.url = SCANNER_URL.format(market=market)
            self.query["markets"] = [market]
        else:
            self.url = SCANNER_URL.format(market="global")
            self.query["markets"] = list(markets)
        return self

    def set_tickers(self, *tickers: str) -> Query:
        self.query.setdefault("symbols", {})["tickers"] = list(tickers)
        self.set_markets()
        return self

    def set_index(self, *indexes: str) -> Query:
        self.query.setdefault("preset", "index_components_market_pages")
        self.query.setdefault("symbols", {})["symbolset"] = list(indexes)
        self.set_markets()
        return self

    def set_property(self, key: str, value: Any) -> Query:
        self.query[key] = value
        return self

    def get_scanner_data_raw(self, **kwargs: Any) -> dict[str, Any]:
        self.query.setdefault("range", DEFAULT_RANGE.copy())
        kwargs.setdefault("headers", HEADERS)
        kwargs.setdefault("timeout", 20)
        resp = requests.post(self.url, json=self.query, **kwargs)
        if not resp.ok:
            resp.reason = f"{resp.reason}\n Body: {resp.text}\n"
            resp.raise_for_status()
        return resp.json()

    def get_scanner_data(self, **kwargs: Any) -> tuple[int, pd.DataFrame]:
        json_obj = self.get_scanner_data_raw(**kwargs)
        rows_count = int(json_obj.get("totalCount", 0))
        rows = json_obj.get("data") or []
        columns = ["ticker", *self.query.get("columns", ())]
        df = pd.DataFrame(([row["s"], *row["d"]] for row in rows), columns=columns)
        return rows_count, df

    def copy(self) -> Query:
        return copy.deepcopy(self)
