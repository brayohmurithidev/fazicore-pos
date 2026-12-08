from typing import Annotated

from pydantic import AfterValidator, PlainSerializer


def _round3(v: float) -> float:
    return round(float(v), 3)


def _whole_or_float(v: float):
    # Keep 5.0 as 5 so existing clients that expect integers keep working.
    # Only genuinely fractional quantities come out as decimals.
    return int(v) if float(v).is_integer() else float(v)


Qty = Annotated[
    float,
    AfterValidator(_round3),
    PlainSerializer(_whole_or_float, return_type=float | int, when_used="json"),
]
