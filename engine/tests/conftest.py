import os
from pathlib import Path

import pytest
from hypothesis import settings

ROOT = Path(__file__).resolve().parents[2]
SHARED = ROOT / "shared"
DATA = Path(__file__).resolve().parent / "data"

settings.register_profile("default", max_examples=100)
settings.register_profile("ci", max_examples=500, derandomize=True)
settings.load_profile("ci" if os.environ.get("CI") else "default")


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    if os.environ.get("CI"):
        return
    skip = pytest.mark.skip(reason="test slow uruchamia się tylko przy ustawionej zmiennej CI")
    for item in items:
        if "slow" in item.keywords:
            item.add_marker(skip)
