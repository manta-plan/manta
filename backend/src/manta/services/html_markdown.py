# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Turns a rendered MkDocs Material page into Markdown that `chunk_markdown` can split.

Only the article is kept, without navigation, buttons, or footer. Headings keep
their anchors as `{#id}`, code blocks become fenced blocks, and each row of a data
table becomes its own paragraph of `header: cell` pairs, so that a chunk can end
between any two rows.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from html.parser import HTMLParser

_VOID_TAGS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)
_SKIPPED_TAGS = frozenset(
    {"button", "form", "img", "input", "nav", "noscript", "script", "style", "svg", "template"}
)
_SKIPPED_CLASSES = frozenset(
    {
        "footnote-backref",
        "headerlink",
        "linenodiv",
        "linenos",
        "md-content__button",
        "md-source-file",
    }
)
_HEADING_TAGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
_BLOCK_TAGS = _HEADING_TAGS | frozenset(
    {
        "address",
        "article",
        "aside",
        "blockquote",
        "body",
        "caption",
        "dd",
        "details",
        "div",
        "dl",
        "dt",
        "figcaption",
        "figure",
        "footer",
        "header",
        "hr",
        "li",
        "main",
        "ol",
        "p",
        "pre",
        "section",
        "summary",
        "table",
        "tbody",
        "td",
        "tfoot",
        "th",
        "thead",
        "tr",
        "ul",
    }
)
_WHITESPACE = re.compile(r"\s+")
_READ_AS_MARKUP = re.compile(r"^(#{1,6}(\s|$)|```|~~~)")
_BLANK_LINES = re.compile(r"\n{3,}")


@dataclass
class _Element:
    tag: str
    attrs: dict[str, str] = field(default_factory=dict)
    children: list[_Element | str] = field(default_factory=list)

    @property
    def classes(self) -> set[str]:
        return set(self.attrs.get("class", "").split())


class _TreeBuilder(HTMLParser):
    """Builds a tree of elements. An end tag closes the nearest open element of
    its name and any left open inside it; an end tag with no open element is ignored."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = _Element("#document")
        self._open = [self.root]

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        element = _Element(tag, {name: value or "" for name, value in attrs})
        self._open[-1].children.append(element)
        if tag not in _VOID_TAGS:
            self._open.append(element)

    def handle_endtag(self, tag: str) -> None:
        for depth in range(len(self._open) - 1, 0, -1):
            if self._open[depth].tag == tag:
                del self._open[depth:]
                return

    def handle_data(self, data: str) -> None:
        self._open[-1].children.append(data)


def _first(element: _Element, tag: str) -> _Element | None:
    for child in element.children:
        if isinstance(child, _Element):
            found = child if child.tag == tag else _first(child, tag)
            if found is not None:
                return found
    return None


def _child_elements(element: _Element, css_class: str) -> list[_Element]:
    return [
        child
        for child in element.children
        if isinstance(child, _Element) and css_class in child.classes
    ]


def _skipped(element: _Element) -> bool:
    return element.tag in _SKIPPED_TAGS or not element.classes.isdisjoint(_SKIPPED_CLASSES)


def _collapse(text: str) -> str:
    return _WHITESPACE.sub(" ", text).strip()


def _literal(text: str) -> str:
    """Puts a backslash before text that `chunk_markdown` would read as a heading
    or a code fence when it starts a line."""
    return f"\\{text}" if _READ_AS_MARKUP.match(text) else text


def _code_span(text: str) -> str:
    if not text:
        return ""
    return f"`` {text} ``" if "`" in text else f"`{text}`"


def _inline(node: _Element | str) -> str:
    """A node as running text: inline code in backticks, every other element as
    its text. Block elements, as in a table cell, are set off by spaces."""
    if isinstance(node, str):
        return node
    if _skipped(node):
        return ""
    if node.tag == "br":
        return " "
    text = "".join(_inline(child) for child in node.children)
    if node.tag == "code":
        return _code_span(_collapse(text))
    return f" {text} " if node.tag in _BLOCK_TAGS else text


def _inline_text(element: _Element) -> str:
    return _collapse("".join(_inline(child) for child in element.children))


def _raw_text(element: _Element) -> str:
    """The text inside a `pre`, verbatim, without line numbers."""
    return "".join(
        child if isinstance(child, str) else _raw_text(child)
        for child in element.children
        if isinstance(child, str) or not _skipped(child)
    )


def _paragraph(run: list[str]) -> list[str]:
    text = _collapse("".join(run))
    return [_literal(text)] if text else []


def _bold(element: _Element) -> list[str]:
    text = _inline_text(element)
    return [f"**{text}**"] if text else []


def _heading(element: _Element) -> list[str]:
    text = _inline_text(element)
    if not text:
        return []
    anchor = element.attrs.get("id")
    suffix = f" {{#{anchor}}}" if anchor else ""
    return [f"{'#' * int(element.tag[1])} {text}{suffix}"]


def _fence(element: _Element) -> list[str]:
    code = _raw_text(element).strip("\n")
    return [f"```\n{code}\n```"] if code.strip() else []


def _list(element: _Element) -> list[str]:
    """A `ul` or `ol` as one block: an item per line, the lines of an item's
    nested blocks indented under it, and no blank lines."""
    lines: list[str] = []
    start = element.attrs.get("start", "1")
    number = int(start) if start.isdigit() else 1
    for child in element.children:
        if not isinstance(child, _Element) or child.tag != "li":
            continue
        marker = f"{number}. " if element.tag == "ol" else "- "
        number += 1
        item = "\n".join(_blocks(child))
        if not item:
            continue
        first, *rest = item.split("\n")
        lines.append(marker + first)
        lines.extend(" " * len(marker) + line if line else line for line in rest)
    return ["\n".join(lines)] if lines else []


def _rows(element: _Element) -> Iterator[_Element]:
    """The `tr` elements of a table, without those of tables nested in its cells."""
    for child in element.children:
        if not isinstance(child, _Element) or child.tag == "table":
            continue
        if child.tag == "tr":
            yield child
        else:
            yield from _rows(child)


def _row_text(header: list[str], cells: list[str]) -> str:
    """A table row as `header: cell` pairs joined with `; `, leaving out empty
    cells. A cell without a header is given alone."""
    parts = [
        f"{header[index]}: {cell}" if index < len(header) and header[index] else cell
        for index, cell in enumerate(cells)
        if cell
    ]
    return _literal("; ".join(parts))


def _table(element: _Element) -> list[str]:
    """A data table as one paragraph per row. The first row is the header when
    all its cells are `th`."""
    blocks = [
        text
        for child in element.children
        if isinstance(child, _Element) and child.tag == "caption"
        for text in _paragraph([_inline(child)])
    ]
    header: list[str] = []
    for position, row in enumerate(_rows(element)):
        cells = [
            child
            for child in row.children
            if isinstance(child, _Element) and child.tag in ("td", "th")
        ]
        texts = [_inline_text(cell) for cell in cells]
        if position == 0 and cells and all(cell.tag == "th" for cell in cells):
            header = texts
        elif any(texts):
            blocks.append(_row_text(header, texts))
    return blocks


def _tabbed_set(element: _Element) -> list[str]:
    """Material's tabbed content, each tab's body after its label as a bold line.
    When labels and bodies do not pair up, all labels come before all bodies."""
    labels = [
        label
        for labels in _child_elements(element, "tabbed-labels")
        for label in labels.children
        if isinstance(label, _Element) and label.tag == "label"
    ]
    bodies = [
        body
        for content in _child_elements(element, "tabbed-content")
        for body in _child_elements(content, "tabbed-block")
    ]
    if not bodies:
        return _blocks(element)
    blocks: list[str] = []
    if len(labels) == len(bodies):
        for label, body in zip(labels, bodies, strict=True):
            blocks.extend(_bold(label))
            blocks.extend(_blocks(body))
        return blocks
    for label in labels:
        blocks.extend(_bold(label))
    for body in bodies:
        blocks.extend(_blocks(body))
    return blocks


def _block(element: _Element) -> list[str]:
    classes = element.classes
    if _skipped(element) or element.tag == "hr":
        return []
    if element.tag in _HEADING_TAGS:
        return _heading(element)
    if element.tag == "pre":
        return _fence(element)
    if element.tag in ("ul", "ol"):
        return _list(element)
    if element.tag == "table" and "highlighttable" not in classes:
        return _table(element)
    if element.tag == "summary" or "admonition-title" in classes:
        return _bold(element)
    if "tabbed-set" in classes:
        return _tabbed_set(element)
    return _blocks(element)


def _blocks(element: _Element) -> list[str]:
    """The children of an element as Markdown blocks. Inline content between
    block children becomes a paragraph."""
    blocks: list[str] = []
    run: list[str] = []
    for child in element.children:
        if isinstance(child, str) or child.tag not in _BLOCK_TAGS:
            run.append(_inline(child))
            continue
        blocks.extend(_paragraph(run))
        run = []
        blocks.extend(_block(child))
    blocks.extend(_paragraph(run))
    return blocks


def _tidy(markdown: str) -> str:
    lines = "\n".join(line.rstrip() for line in markdown.split("\n"))
    return _BLANK_LINES.sub("\n\n", lines).strip()


def article_markdown(html: str) -> str:
    """The main text of a rendered MkDocs Material page, as Markdown.

    It takes the page's `article`, or its `body` when it has none, or else the
    whole input.
    """
    builder = _TreeBuilder()
    builder.feed(html)
    builder.close()
    root = _first(builder.root, "article") or _first(builder.root, "body") or builder.root
    return _tidy("\n\n".join(_block(root)))
