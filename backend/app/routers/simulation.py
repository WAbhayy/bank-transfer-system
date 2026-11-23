from __future__ import annotations

from fastapi import APIRouter

from ..schemas import SimulationRequest, SimulationReset, SimulationResult
from ..services.simulation import reset_simulation, run_simulation

router = APIRouter(prefix="/simulation", tags=["simulation"])


@router.post("/run", response_model=SimulationResult)
def run(body: SimulationRequest):
    """Run N threads at once. mode 'broken' is INTENTIONALLY BUGGY (demo only)."""
    return run_simulation(body)


@router.post("/reset", response_model=SimulationReset)
def reset():
    """Restore seed balances; delete transactions with id 1000..999,999,999. Seed history and bulk perf rows stay."""
    return reset_simulation()
