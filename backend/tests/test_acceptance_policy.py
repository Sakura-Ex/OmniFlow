"""Check original-unit acceptance independently of optimizer conditioning."""

import numpy as np
import json
from pathlib import Path
import pytest

from backend.solver.schema import LPRequest
from backend.solver.service import SolverLimits, _candidate, _compile


CASES = json.loads((Path(__file__).parents[2] / 'fixtures/lp/acceptance-policy.json').read_text())


@pytest.mark.parametrize('case', CASES, ids=lambda case: case['id'])
def test_shared_original_unit_thresholds(case):
    """Mathematical accept/reject cases are independent of emitted passed flags."""
    limits = SolverLimits()
    model = _compile(LPRequest.model_validate(case['request']), limits)
    assert (_candidate(model, np.array(case['values']), [], limits) is not None) == case['accept']


def test_v1_requests_are_rejected_atomically(client, production_graph):
    """An old caller cannot silently receive changed numerical semantics."""
    production_graph['schema_version'] = 'omniflow.lp.v1'
    result = client.post('/api/calculate', json=production_graph)
    assert result.status_code == 422
    assert result.json()['schema_version'] == 'omniflow.solver.lp.v2'
    assert result.json()['status'] == 'invalid_model'


def test_cancellation_cannot_expand_business_tolerance(production_graph):
    """Large cancelling products do not authorize a small RHS mismatch."""
    production_graph['equalities'] = {'row_ids': ['cancel'], 'rhs': [0.001],
        'entries': [{'row': 0, 'col': 0, 'value': 1e12},
                    {'row': 0, 'col': 1, 'value': -1e12}]}
    limits = SolverLimits()
    model = _compile(LPRequest.model_validate(production_graph), limits)
    assert _candidate(model, np.array([1, 1, 1]), [], limits) is None


def test_inactive_opposite_bound_cannot_expand_tolerance(production_graph):
    """A distant upper bound cannot hide a violated lower bound."""
    production_graph['equalities'] = {'row_ids': [], 'rhs': [], 'entries': []}
    production_graph['variables'][0]['upper'] = 1e20
    limits = SolverLimits()
    model = _compile(LPRequest.model_validate(production_graph), limits)
    assert _candidate(model, np.array([-1, 0, 0]), [], limits) is None
