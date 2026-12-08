from app.core.features import ALL_FEATURE_KEYS
from app.core.presets import PRESETS, preset_flags, preset_for
from app.models.organization import OrgType


def test_every_org_type_has_a_preset():
    assert set(PRESETS) == set(OrgType)


def test_preset_features_are_known_keys():
    for t, p in PRESETS.items():
        assert set(p.features) <= ALL_FEATURE_KEYS, t
        assert p.units and p.categories, t


def test_flags_are_complete_and_always_on_kept():
    f = preset_flags(OrgType.SHOP)
    assert set(f) == ALL_FEATURE_KEYS
    assert f["credit_system"] and f["thermal_printing"] and not f["multi_branch"]


def test_unknown_falls_back_to_other():
    assert preset_for(OrgType.OTHER).scanner_mode is False
