# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Turns a rendered MkDocs Material page into Markdown that `chunk_markdown` can split.

markdownify does the conversion. This module adds what is particular to Material
pages and to the chunker: only the article is kept, without navigation, buttons, or
footer. Headings keep their anchors as `{#id}`, code blocks become fenced blocks
without line numbers, and each row of a data table becomes its own paragraph of
`header: cell` pairs, so that a chunk can end between any two rows.
"""

import re
from typing import override

from bs4 import BeautifulSoup, Tag
from markdownify import ATX, MarkdownConverter

_SKIPPED_TAGS = [
    "button",
    "form",
    "img",
    "input",
    "nav",
    "noscript",
    "script",
    "style",
    "svg",
    "template",
]
_SKIPPED_CLASSES = [
    "footnote-backref",
    "headerlink",
    "linenodiv",
    "linenos",
    "md-content__button",
    "md-source-file",
]
_TEXT_ONLY_TAGS = ["a", "b", "em", "i", "span", "strong", "sub", "sup"]
_WHITESPACE = re.compile(r"\s+")
_READ_AS_MARKUP = re.compile(r"^(#{1,6}(\s|$)|```|~~~)")
_BLANK_LINES = re.compile(r"\n{3,}")
_EMPTY_LINES = re.compile(r"\n\s*\n")


def _collapse(text: str) -> str:
    return _WHITESPACE.sub(" ", text).strip()


def _literal(text: str) -> str:
    """Puts a backslash before text that `chunk_markdown` would read as a heading
    or a code fence when it starts a line."""
    return f"\\{text}" if _READ_AS_MARKUP.match(text) else text


def _block(text: str) -> str:
    return f"\n\n{text}\n\n" if text else ""


def _bold_paragraph(soup: BeautifulSoup, element: Tag) -> Tag:
    paragraph = soup.new_tag("p", attrs={"class": "admonition-title"})
    paragraph.extend(list(element.contents))
    return paragraph


def _drop_chrome(root: Tag) -> None:
    for element in root.find_all(_SKIPPED_TAGS):
        element.decompose()
    for element in root.select(", ".join(f".{css_class}" for css_class in _SKIPPED_CLASSES)):
        element.decompose()


def _unwrap_highlight_tables(root: Tag) -> None:
    """A Pygments table with line numbers is code, not data: it becomes its code
    cell's `pre`, once `_drop_chrome` has taken the numbers out."""
    for table in root.select("table.highlighttable"):
        code = table.select_one("td.code pre")
        if code is None:
            table.decompose()
        else:
            table.replace_with(code.extract())


def _flatten_tabbed_sets(soup: BeautifulSoup, root: Tag) -> None:
    """Material's tabbed content, each tab's body after its label as a bold line.
    When labels and bodies do not pair up, all labels come before all bodies."""
    for tabbed in root.select("div.tabbed-set"):
        labels = tabbed.select(":scope > .tabbed-labels > label")
        bodies = tabbed.select(":scope > .tabbed-content > .tabbed-block")
        if not bodies:
            continue
        titles = [_bold_paragraph(soup, label) for label in labels]
        order = (
            [part for pair in zip(titles, bodies, strict=True) for part in pair]
            if len(titles) == len(bodies)
            else [*titles, *bodies]
        )
        flat = soup.new_tag("div")
        flat.extend([part.extract() for part in order])
        tabbed.replace_with(flat)


class _ArticleConverter(MarkdownConverter):
    class Options(MarkdownConverter.DefaultOptions):
        heading_style = ATX
        bullets = "-"
        escape_asterisks = False
        escape_underscores = False
        strip = _TEXT_ONLY_TAGS
        wrap = True
        wrap_width = None

    @override
    def convert_hN(self, n: int, el: Tag, text: str, parent_tags: set[str]) -> str:
        text = _collapse(text)
        if not text or "_inline" in parent_tags:
            return text
        anchor = el.get("id")
        suffix = f" {{#{anchor}}}" if anchor else ""
        return _block(f"{'#' * n} {text}{suffix}")

    @override
    def convert_p(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        if "_inline" in parent_tags:
            return f" {text.strip()} "
        text = _literal(_collapse(text))
        if "admonition-title" in el.get_attribute_list("class"):
            return _block(f"**{text}**" if text else "")
        return _block(text)

    def convert_summary(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        text = _collapse(text)
        return _block(f"**{text}**" if text else "")

    @override
    def convert_div(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        """A div of running text, such as a block of TeX, is a paragraph and is
        escaped like one; a div of blocks, which hold line breaks, passes them on."""
        if "_inline" in parent_tags:
            return f" {text.strip()} "
        text = text.strip()
        return _block(_literal(text) if "\n" not in text else text)

    @override
    def convert_br(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        return " "

    @override
    def convert_hr(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        return ""

    @override
    def convert_pre(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        code = el.get_text().strip("\n")
        return _block(f"```\n{code}\n```") if code.strip() else ""

    @override
    def convert_list(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        """A list as one block, without blank lines, so that the chunker keeps it
        together where it can."""
        text = _EMPTY_LINES.sub("\n", text.strip("\n"))
        if "li" in parent_tags:
            return "\n" + text
        return _block(text)

    convert_ul = convert_list
    convert_ol = convert_list

    @override
    def convert_table(self, el: Tag, text: str, parent_tags: set[str]) -> str:
        """A data table as one paragraph per row. The first row is the header when
        all its cells are `th`."""
        caption = el.find("caption", recursive=False)
        blocks = [_collapse(self.process_tag(caption, parent_tags))] if caption else []
        header: list[str] = []
        for position, row in enumerate(_rows(el)):
            cells = row.find_all(["td", "th"], recursive=False)
            texts = [self._cell_text(cell, parent_tags) for cell in cells]
            if position == 0 and cells and all(cell.name == "th" for cell in cells):
                header = texts
            elif any(texts):
                blocks.append(_row_text(header, texts))
        return "".join(_block(block) for block in blocks if block)

    def _cell_text(self, cell: Tag, parent_tags: set[str]) -> str:
        """A cell's content as running text, without the pipes of a Markdown table."""
        inline = parent_tags | {cell.name, "_inline"}
        return _collapse("".join(self.process_element(child, inline) for child in cell.children))


def _rows(table: Tag) -> list[Tag]:
    """The `tr` elements of a table, without those of tables nested in its cells."""
    return [row for row in table.find_all("tr") if row.find_parent("table") is table]


def _row_text(header: list[str], cells: list[str]) -> str:
    """A table row as `header: cell` pairs joined with `; `, leaving out empty
    cells. A cell without a header is given alone."""
    parts = [
        f"{header[index]}: {cell}" if index < len(header) and header[index] else cell
        for index, cell in enumerate(cells)
        if cell
    ]
    return _literal("; ".join(parts))


def _tidy(markdown: str) -> str:
    lines = "\n".join(line.rstrip() for line in markdown.split("\n"))
    return _BLANK_LINES.sub("\n\n", lines).strip()


def article_markdown(html: str) -> str:
    """The main text of a rendered MkDocs Material page, as Markdown.

    It takes the page's `article`, or its `body` when it has none, or else the
    whole input.
    """
    soup = BeautifulSoup(html, "html.parser")
    root = soup.find("article") or soup.find("body") or soup
    _drop_chrome(root)
    _unwrap_highlight_tables(root)
    _flatten_tabbed_sets(soup, root)
    return _tidy(_ArticleConverter().convert_soup(root))
