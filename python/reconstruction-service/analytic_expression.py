"""Safely validate and evaluate the supported analytical expression language."""

from __future__ import annotations

import ast
from dataclasses import dataclass
from typing import Callable

import numpy as np


MAX_EXPRESSION_LENGTH = 500
MAX_AST_DEPTH = 30
MAX_AST_NODES = 200


@dataclass
class AnalyticalExpressionError(ValueError):
    code: str
    message: str
    position: int | None = None

    def __str__(self) -> str:
        return self.message


def _sinc(value: np.ndarray) -> np.ndarray:
    return np.where(value == 0, 1.0, np.sin(value) / value)


def _elementwise_min(*values: np.ndarray) -> np.ndarray:
    if not values:
        raise TypeError("min requires at least one argument")
    return np.minimum.reduce(values)


def _elementwise_max(*values: np.ndarray) -> np.ndarray:
    if not values:
        raise TypeError("max requires at least one argument")
    return np.maximum.reduce(values)


_FUNCTIONS: dict[str, Callable[..., np.ndarray]] = {
    "sin": np.sin,
    "cos": np.cos,
    "tan": np.tan,
    "asin": np.arcsin,
    "acos": np.arccos,
    "atan": np.arctan,
    "atan2": np.arctan2,
    "sinh": np.sinh,
    "cosh": np.cosh,
    "tanh": np.tanh,
    "exp": np.exp,
    "log": np.log,
    "log10": np.log10,
    "sqrt": np.sqrt,
    "abs": np.abs,
    "min": _elementwise_min,
    "max": _elementwise_max,
    "sign": np.sign,
    "floor": np.floor,
    "ceil": np.ceil,
    "sinc": _sinc,
    "deg2rad": np.deg2rad,
}

_CONSTANTS = {"pi": np.float64(np.pi), "e": np.float64(np.e)}
_VARIABLE_NAMES = {"theta", "phi"}
_BINARY_OPERATORS: dict[type[ast.operator], Callable[..., np.ndarray]] = {
    ast.Add: np.add,
    ast.Sub: np.subtract,
    ast.Mult: np.multiply,
    ast.Div: np.divide,
    ast.Pow: np.power,
}
_UNARY_OPERATORS: dict[type[ast.unaryop], Callable[..., np.ndarray]] = {
    ast.UAdd: np.positive,
    ast.USub: np.negative,
}
_ALLOWED_NODE_TYPES = (
    ast.Expression,
    ast.BinOp,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.Pow,
    ast.UnaryOp,
    ast.UAdd,
    ast.USub,
    ast.Call,
    ast.Name,
    ast.Constant,
    ast.Load,
)


class _AstValidator:
    @staticmethod
    def _position(node: ast.AST) -> int | None:
        column = getattr(node, "col_offset", None)
        return column if isinstance(column, int) else None

    def _reject(self, code: str, message: str, node: ast.AST) -> None:
        raise AnalyticalExpressionError(code, message, self._position(node))

    def validate(self, node: ast.AST) -> None:
        if not isinstance(node, _ALLOWED_NODE_TYPES):
            self._reject("FORBIDDEN_NODE", f"{type(node).__name__} is not allowed", node)

        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
                self._reject("FORBIDDEN_NODE", "only integer and float constants are allowed", node)
            return

        if isinstance(node, ast.Name):
            if node.id in _FUNCTIONS:
                self._reject("FORBIDDEN_NODE", "function names must be called", node)
            if node.id not in _VARIABLE_NAMES | set(_CONSTANTS):
                self._reject("UNKNOWN_SYMBOL", f"unknown symbol: {node.id}", node)
            return

        if isinstance(node, ast.Call):
            if not isinstance(node.func, ast.Name):
                self._reject("FORBIDDEN_NODE", "function calls must use a bare function name", node)
            if node.keywords or any(isinstance(argument, ast.Starred) for argument in node.args):
                self._reject("FORBIDDEN_NODE", "keyword and starred arguments are not allowed", node)
            if node.func.id not in _FUNCTIONS:
                self._reject("UNKNOWN_FUNCTION", f"unknown function: {node.func.id}", node.func)
            for argument in node.args:
                self.validate(argument)
            return

        for child in ast.iter_child_nodes(node):
            self.validate(child)


def _ast_size(node: ast.AST, depth: int = 1) -> tuple[int, int]:
    """Return total node count and maximum depth, including context/operator nodes."""
    count = 1
    maximum_depth = depth
    for child in ast.iter_child_nodes(node):
        child_count, child_depth = _ast_size(child, depth + 1)
        count += child_count
        maximum_depth = max(maximum_depth, child_depth)
    return count, maximum_depth


def _evaluate(node: ast.AST, variables: dict[str, np.ndarray]) -> object:
    if isinstance(node, ast.Expression):
        return _evaluate(node.body, variables)
    if isinstance(node, ast.Constant):
        # Float64 constants keep integer exponentiation in bounded NumPy arithmetic.
        return np.float64(node.value)
    if isinstance(node, ast.Name):
        if node.id in variables:
            return variables[node.id]
        if node.id in _CONSTANTS:
            return _CONSTANTS[node.id]
        raise RuntimeError("validated function name appeared outside a call")
    if isinstance(node, ast.BinOp):
        operation = _BINARY_OPERATORS[type(node.op)]
        return operation(_evaluate(node.left, variables), _evaluate(node.right, variables))
    if isinstance(node, ast.UnaryOp):
        operation = _UNARY_OPERATORS[type(node.op)]
        return operation(_evaluate(node.operand, variables))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        function = _FUNCTIONS[node.func.id]
        arguments = [_evaluate(argument, variables) for argument in node.args]
        try:
            return function(*arguments)
        except (TypeError, ValueError, OverflowError) as error:
            raise AnalyticalExpressionError(
                "SYNTAX",
                f"invalid arguments to {node.func.id}: {error}",
                getattr(node, "col_offset", None),
            ) from error
    raise RuntimeError(f"unexpected validated AST node: {type(node).__name__}")


def evaluate_expression(
    expression: str,
    theta: np.ndarray,
    phi: np.ndarray,
) -> np.ndarray:
    """Evaluate a validated expression over broadcastable theta/phi arrays."""
    if not isinstance(expression, str) or not expression.strip():
        raise AnalyticalExpressionError("EMPTY", "expression must not be empty")
    if len(expression) > MAX_EXPRESSION_LENGTH:
        raise AnalyticalExpressionError("TOO_LONG", "expression exceeds 500 characters")

    normalized_expression = expression.replace("^", "**")
    try:
        tree = ast.parse(normalized_expression, mode="eval")
    except SyntaxError as error:
        position = error.offset - 1 if error.offset is not None else None
        raise AnalyticalExpressionError("SYNTAX", error.msg, position) from error
    except RecursionError as error:
        raise AnalyticalExpressionError("TOO_COMPLEX", "expression nesting is too deep") from error

    node_count, depth = _ast_size(tree)
    if node_count > MAX_AST_NODES or depth > MAX_AST_DEPTH:
        raise AnalyticalExpressionError("TOO_COMPLEX", "expression exceeds the AST complexity limit")
    _AstValidator().validate(tree)
    theta_grid, phi_grid = np.broadcast_arrays(
        np.asarray(theta, dtype=np.float64),
        np.asarray(phi, dtype=np.float64),
    )
    variables = {"theta": theta_grid, "phi": phi_grid}

    with np.errstate(all="ignore"):
        try:
            result = np.asarray(_evaluate(tree, variables))
        except AnalyticalExpressionError:
            raise
        except (TypeError, ValueError, OverflowError, ZeroDivisionError) as error:
            raise AnalyticalExpressionError("SYNTAX", str(error)) from error

    if np.iscomplexobj(result):
        raise AnalyticalExpressionError("SYNTAX", "complex expression results are not supported")
    try:
        return np.broadcast_to(np.asarray(result, dtype=np.float64), theta_grid.shape)
    except (TypeError, ValueError, OverflowError) as error:
        raise AnalyticalExpressionError("SYNTAX", "expression did not produce real numeric values") from error
