"""Standard-library source attribution and JUnit evidence for the shared gate."""
import ast
import io
import json
import sys
import tokenize
import xml.etree.ElementTree as ET
from importlib.metadata import version


def locations(request):
    """Map changed Python tokens to their smallest executable statement owners.

    Args:
        request: Source text and one-based changed and executable line numbers.

    Returns:
        Sorted affected executable lines and an optional fallback reason. An
        unmapped significant token causes attribution to the entire file.
    """
    source = request["source"]
    tree = ast.parse(source)
    significant = set()
    ignored = {tokenize.COMMENT, tokenize.NL, tokenize.NEWLINE, tokenize.INDENT,
               tokenize.DEDENT, tokenize.ENDMARKER, tokenize.ENCODING}
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type not in ignored:
            significant.update(range(token.start[0], token.end[0] + 1))
    statements = [node for node in ast.walk(tree) if isinstance(node, ast.stmt)]
    def start(node):
        """Include decorators in a statement's first source line."""
        return min([node.lineno] + [item.lineno for item in getattr(node, "decorator_list", [])])

    executable = set(request["executable"])
    affected = set()
    for line in set(request["changed"]) & significant:
        candidates = [node for node in statements if start(node) <= line <= node.end_lineno]
        if not candidates:
            return {"lines": sorted(executable), "fallback": "Unmapped significant Python token"}
        # A docstring may have no measured line; keep its nearest executable
        # enclosing statement rather than attributing unrelated file siblings.
        for node in sorted(candidates, key=lambda node: node.end_lineno - start(node)):
            owners = {value for value in executable if start(node) <= value <= node.end_lineno}
            if owners:
                affected.update(owners)
                break
        else:
            return {"lines": sorted(executable), "fallback": "Statement has no executable coverage owner"}
    return {"lines": sorted(affected), "fallback": None}


def evidence(request):
    """Summarize pytest's JUnit report for the coverage gate.

    Args:
        request: Mapping with the path to the JUnit XML report.

    Returns:
        Counts of cases, failures, errors, and skips, plus runtime versions.
    """
    root = ET.parse(request["junit"]).getroot()
    cases = list(root.iter("testcase"))
    return {"tests": len(cases), "failures": sum(case.find("failure") is not None for case in cases),
            "errors": sum(case.find("error") is not None for case in cases),
            "skipped": sum(case.find("skipped") is not None for case in cases),
            "versions": {"python": sys.version, "coverage": version("coverage"), "pytest": version("pytest")}}


request = json.load(sys.stdin)
print(json.dumps(locations(request) if request["mode"] == "locations" else evidence(request)))
