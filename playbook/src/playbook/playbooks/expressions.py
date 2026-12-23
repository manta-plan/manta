# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Parse and evaluate the `${{ ... }}` expressions of a playbook document, without `eval`.

A value that is one whole expression evaluates to a value of its own type. A value with
text around its expressions evaluates to text, with the value of each expression
written in its place.
"""

import operator
import re
from collections.abc import Callable, Iterable, Iterator, Mapping
from dataclasses import dataclass
from typing import Any

from lark import Lark, Token, Transformer, UnexpectedCharacters, UnexpectedToken, v_args

ROOTS = frozenset({"inputs"})
"""The names a reference can start with."""

EXPRESSION_START = "${{"

_GRAMMAR = r"""
?start: disjunction
?disjunction: conjunction ("||" conjunction)*
?conjunction: comparison ("&&" comparison)*
?comparison: unary (COMPARE unary)?
?unary: "!" unary -> negation
      | "(" disjunction ")"
      | NAME "(" [disjunction ("," disjunction)*] ")" -> call
      | STRING -> string
      | NUMBER -> number
      | KEYWORD -> keyword
      | NAME ("." NAME)* -> ref

COMPARE: "==" | "!=" | "<=" | ">=" | "<" | ">"
STRING: /'(?:[^']|'')*'/
NUMBER: /-?\d+(?:\.\d+)?/
KEYWORD.2: /(?:true|false|null)\b/
NAME: /[A-Za-z_]\w*/

%ignore /\s+/
"""
_KEYWORDS: dict[str, object] = {"true": True, "false": False, "null": None}
_COMPARISONS: dict[str, Callable[[Any, Any], bool]] = {
    "==": operator.eq,
    "!=": operator.ne,
    "<": operator.lt,
    "<=": operator.le,
    ">": operator.gt,
    ">=": operator.ge,
}
_ORDERINGS = frozenset({"<", "<=", ">", ">="})
_BODY = re.compile(r"((?:'[^']*'|[^'])*?)\}\}")
_FORMAT_FIELD = re.compile(r"\{\{|\}\}|\{(\d+)\}|[{}]")


class ExpressionError(ValueError):
    """Raised for an expression that cannot be parsed or evaluated."""


@dataclass(frozen=True)
class Const:
    value: object


@dataclass(frozen=True)
class Ref:
    root: str
    path: tuple[str, ...] = ()

    def __str__(self) -> str:
        return ".".join((self.root, *self.path))


@dataclass(frozen=True)
class Not:
    operand: "Node"


@dataclass(frozen=True)
class Logical:
    op: str
    operands: tuple["Node", ...]


@dataclass(frozen=True)
class Compare:
    op: str
    left: "Node"
    right: "Node"


@dataclass(frozen=True)
class Call:
    name: str
    args: tuple["Node", ...]


@dataclass(frozen=True)
class Template:
    parts: tuple["Node", ...]


Node = Const | Ref | Not | Logical | Compare | Call | Template


@v_args(inline=True)
class _Build(Transformer[Token, Node]):
    def disjunction(self, *operands: Node) -> Logical:
        return Logical("||", operands)

    def conjunction(self, *operands: Node) -> Logical:
        return Logical("&&", operands)

    def comparison(self, left: Node, op: Token, right: Node) -> Compare:
        return Compare(str(op), left, right)

    def negation(self, operand: Node) -> Not:
        return Not(operand)

    def string(self, token: Token) -> Const:
        return Const(token[1:-1].replace("''", "'"))

    def number(self, token: Token) -> Const:
        return Const(float(token) if "." in token else int(token))

    def keyword(self, token: Token) -> Const:
        return Const(_KEYWORDS[token])

    def ref(self, root: Token, *path: Token) -> Ref:
        return Ref(str(root), tuple(map(str, path)))

    def call(self, name: Token, *args: Node | None) -> Call:
        return Call(str(name), tuple(arg for arg in args if arg is not None))


_PARSER = Lark(_GRAMMAR, parser="lalr", transformer=_Build())


def _parse_body(body: str) -> Node:
    try:
        node: Node = _PARSER.parse(body)
    except UnexpectedCharacters as exc:
        rest = body[exc.pos_in_stream :].strip()
        raise ExpressionError(
            f"The expression {body!r} cannot be read from {rest!r} onwards"
        ) from exc
    except UnexpectedToken as exc:
        if exc.token.type == "$END":
            raise ExpressionError(f"The expression {body!r} ends before it is complete") from exc
        raise ExpressionError(
            f"The expression {body!r} cannot be read at {exc.token.value!r}"
        ) from exc
    for part in _nodes(node):
        match part:
            case Ref(root) if root not in ROOTS:
                raise ExpressionError(
                    f"The expression {body!r} reads {root!r}, which no expression can read. "
                    f"Start each reference with one of {sorted(ROOTS)}."
                )
            case Call(name, args) if not _takes(name, len(args)):
                raise ExpressionError(
                    f"The expression {body!r} calls {name}() with {len(args)} arguments. "
                    f"The functions are format('text {{0}}', value, ...) and "
                    f"case(condition, value, ..., default), which takes an odd number."
                )
    return node


def _takes(name: str, count: int) -> bool:
    match name:
        case "format":
            return count >= 1
        case "case":
            return count >= 3 and count % 2 == 1
    return False


def _unclosed(text: str, piece: str) -> ExpressionError:
    """The error for `text`, whose expression opened in `piece` never ends.

    An odd number of `'` after the `${{` leaves a string open, which swallows any `}}`.
    """
    if piece[piece.index(EXPRESSION_START) :].count("'") % 2:
        return ExpressionError(
            f"{text!r} opens a string with `'` that no `'` closes. "
            f"Close it with `'`, and write a `'` inside it as `''`."
        )
    return ExpressionError(
        f"{text!r} opens an expression with `${{{{` that no `}}}}` closes. Close it with `}}}}`."
    )


def _split(text: str) -> Iterator[Node]:
    position = 0
    while (start := text.find(EXPRESSION_START, position)) != -1:
        if start > position:
            yield Const(text[position:start])
        body = _BODY.match(text, start + len(EXPRESSION_START))
        if body is None:
            raise _unclosed(text, text[start:])
        yield _parse_body(body.group(1))
        position = body.end()
    if position < len(text):
        yield Const(text[position:])


def is_expression(value: object) -> bool:
    """Return whether `value` is a string that contains an expression, whole or not."""
    return isinstance(value, str) and EXPRESSION_START in value


def parse(text: str) -> Node:
    """Parse text that holds one or more `${{ ... }}` expressions.

    Text that is one whole expression, apart from the space around it, parses to that
    expression. Other text parses to a `Template` of its text and expressions.
    """
    if not is_expression(text):
        raise ExpressionError(f"{text!r} contains no `${{{{ ... }}}}` expression")
    whole = tuple(_split(text.strip()))
    return whole[0] if len(whole) == 1 else Template(tuple(_split(text)))


def check_expression(text: str) -> str:
    """Return `text` if it is one whole expression that parses."""
    if isinstance(parse(text), Template):
        raise ExpressionError(
            f"{text!r} mixes an expression with other text. Write a condition as one whole "
            f"`${{{{ ... }}}}` expression."
        )
    return text


def _nodes(node: Node) -> Iterator[Node]:
    yield node
    match node:
        case Not(operand):
            yield from _nodes(operand)
        case Compare(_, left, right):
            yield from _nodes(left)
            yield from _nodes(right)
        case Logical(_, children) | Call(_, children) | Template(children):
            for child in children:
                yield from _nodes(child)


def refs(node: Node) -> set[Ref]:
    """Return every reference that `node` reads."""
    return {ref for ref in _nodes(node) if isinstance(ref, Ref)}


def input_names(nodes: Iterable[Node]) -> frozenset[str]:
    """Return the names of the inputs that `nodes` read."""
    return frozenset(ref.path[0] for node in nodes for ref in refs(node) if ref.path)


def _lookup(ref: Ref, scope: Mapping[str, Any]) -> object:
    """Return the value of `ref`. An entry of a null input, such as a skipped `dict`, is null."""
    if ref.root not in scope:
        raise ExpressionError(f"{ref} cannot be read here: nothing provides {ref.root!r}")
    value = scope[ref.root]
    for name in ref.path:
        if value is None:
            return None
        if not isinstance(value, Mapping) or name not in value:
            raise ExpressionError(f"{ref} does not exist")
        value = value[name]
    return value


def _compare(op: str, left: object, right: object) -> bool:
    numbers = all(isinstance(x, int | float) and not isinstance(x, bool) for x in (left, right))
    texts = all(isinstance(x, str) for x in (left, right))
    if op in _ORDERINGS and not (numbers or texts):
        raise ExpressionError(
            f"{left!r} {op} {right!r} cannot be evaluated. "
            f"`{op}` compares two numbers or two strings."
        )
    return _COMPARISONS[op](left, right)


def _text(value: object) -> str:
    match value:
        case None:
            raise ExpressionError(
                "null cannot be written into text. Give the value it reads, or write "
                "`case(<value> != null, <text>, null)` to leave the whole setting null."
            )
        case bool():
            return str(value).lower()
        case str() | int() | float():
            return str(value)
    raise ExpressionError(
        f"{value!r} cannot be written into text. Read one value of it, such as a number."
    )


def _format(template: object, *args: object) -> str:
    if not isinstance(template, str):
        raise ExpressionError(
            f"format() is given {template!r} as its first argument. "
            f"Give it text, such as 'seg_{{0}}'."
        )

    def field(match: re.Match[str]) -> str:
        token = match.group(0)
        if token in ("{{", "}}"):
            return token[0]
        if match.group(1) is None:
            raise ExpressionError(
                f"format({template!r}, ...) has a lone {token!r}. "
                f"Write {token * 2!r} for the brace itself."
            )
        index = int(match.group(1))
        if index >= len(args):
            raise ExpressionError(
                f"format({template!r}, ...) reads {{{index}}}, but the text is followed by "
                f"{len(args)} value(s). Number the values from {{0}}."
            )
        return _text(args[index])

    return _FORMAT_FIELD.sub(field, template)


def _case(args: tuple[Node, ...], scope: Mapping[str, Any]) -> object:
    for condition, value in zip(args[:-1:2], args[1::2], strict=True):
        result = evaluate(condition, scope)
        if not isinstance(result, bool):
            raise ExpressionError(
                f"case() is given {result!r} as a condition. "
                f"Give it a comparison, such as inputs.segments != null."
            )
        if result:
            return evaluate(value, scope)
    return evaluate(args[-1], scope)


def evaluate(node: Node, scope: Mapping[str, Any]) -> object:
    """Return the value of `node`, with each reference read from `scope` by its root name."""
    match node:
        case Const(value):
            return value
        case Ref():
            return _lookup(node, scope)
        case Not(operand):
            return not evaluate(operand, scope)
        case Logical("&&", operands):
            return all(evaluate(operand, scope) for operand in operands)
        case Logical(_, operands):
            return any(evaluate(operand, scope) for operand in operands)
        case Compare(op, left, right):
            return _compare(op, evaluate(left, scope), evaluate(right, scope))
        case Call("case", args):
            return _case(args, scope)
        case Call(_, args):
            return _format(*(evaluate(arg, scope) for arg in args))
        case Template(parts):
            return "".join(_text(evaluate(part, scope)) for part in parts)


def map_expressions(value: object, function: Callable[[Node], object]) -> object:
    """Return `value` with each expression in it, at any depth, replaced by `function(node)`."""
    if isinstance(value, dict):
        return {key: map_expressions(item, function) for key, item in value.items()}
    if isinstance(value, list):
        return [map_expressions(item, function) for item in value]
    if is_expression(value):
        return function(parse(value))
    return value


def expressions_in(value: object) -> list[Node]:
    """Return each expression in `value`, at any depth, parsed."""
    nodes: list[Node] = []
    map_expressions(value, nodes.append)
    return nodes


def check_expressions_in(value: object) -> object:
    """Return `value` if every expression in it parses."""
    map_expressions(value, lambda node: node)
    return value


def substitute(value: object, scope: Mapping[str, Any]) -> object:
    """Return `value` with each expression in it evaluated against `scope`."""
    return map_expressions(value, lambda node: evaluate(node, scope))
