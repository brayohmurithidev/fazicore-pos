"""Business-type presets: one table drives signup defaults.

A preset decides the feature flags a new trial org starts with, the units and
categories seeded for it, and whether the till opens in scanner mode. Keep all
per-type differences here so the signup flow has no type-specific branches.
"""
from dataclasses import dataclass

from app.core.features import resolve_flags
from app.models.organization import OrgType


@dataclass(frozen=True)
class Preset:
    features: dict[str, bool]
    units: tuple[str, ...]
    categories: tuple[str, ...]
    scanner_mode: bool


_COMMON_UNITS = ("piece", "pack", "carton")

PRESETS: dict[OrgType, Preset] = {
    OrgType.SHOP: Preset(
        {"mpesa_manual": True, "credit_system": True, "custom_units": True},
        ("piece", "kg", "litre", "pack"),
        ("Food", "Drinks", "Household", "Personal care"),
        False,
    ),
    OrgType.GROCERY: Preset(
        {"mpesa_manual": True, "credit_system": True, "custom_units": True},
        ("kg", "piece", "bunch", "litre"),
        ("Vegetables", "Fruit", "Cereals", "Dairy"),
        False,
    ),
    OrgType.MINIMART: Preset(
        {"mpesa_manual": True, "credit_system": True, "custom_units": True},
        ("piece", "pack", "kg", "litre"),
        ("Food", "Drinks", "Snacks", "Household"),
        True,
    ),
    OrgType.SUPERMARKET: Preset(
        {"mpesa_manual": True, "credit_system": True, "custom_units": True,
         "supplier_management": True, "inventory_analytics": True},
        ("piece", "pack", "kg", "litre", "carton"),
        ("Food", "Drinks", "Household", "Personal care", "Electronics"),
        True,
    ),
    OrgType.RETAIL: Preset(
        {"mpesa_manual": True, "custom_units": True, "supplier_management": True},
        _COMMON_UNITS,
        ("General",),
        True,
    ),
    OrgType.WHOLESALE: Preset(
        {"mpesa_manual": True, "credit_system": True, "custom_units": True,
         "supplier_management": True},
        ("piece", "carton", "bale", "kg"),
        ("General",),
        True,
    ),
    OrgType.BOUTIQUE: Preset(
        {"mpesa_manual": True, "product_images": True},
        ("piece", "pair", "set"),
        ("Women", "Men", "Kids", "Accessories"),
        False,
    ),
    OrgType.ELECTRONICS: Preset(
        {"mpesa_manual": True, "credit_system": True, "custom_units": True, "supplier_management": True},
        ("piece", "pack", "box"),
        ("Laptops", "Phones & tablets", "Accessories", "Storage & memory", "Cables & chargers"),
        True,
    ),
    OrgType.BAR: Preset(
        {"mpesa_manual": True, "credit_system": True},
        ("bottle", "tot", "crate", "piece"),
        ("Beer", "Spirits", "Soft drinks", "Snacks"),
        False,
    ),
    OrgType.RESTAURANT: Preset(
        {"mpesa_manual": True},
        ("plate", "piece", "litre"),
        ("Mains", "Drinks", "Sides"),
        False,
    ),
    OrgType.OTHER: Preset({"mpesa_manual": True}, _COMMON_UNITS, ("General",), False),
}


def preset_for(org_type: OrgType) -> Preset:
    return PRESETS.get(org_type, PRESETS[OrgType.OTHER])


def preset_flags(org_type: OrgType) -> dict[str, bool]:
    """Full flag map (all known keys) for a new org of this type."""
    return resolve_flags(preset_for(org_type).features)
