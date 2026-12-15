# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import re

from manta.services.doc_ingest_service import MAX_CHUNK_CHARS, chunk_markdown
from manta.services.html_markdown import article_markdown

ATTRIBUTE_HEADER = (
    "<thead><tr><th>attribute</th><th>type</th><th>unit</th><th>default</th>"
    "<th>description</th><th>status</th></tr></thead>"
)


def _page(article: str) -> str:
    return f"""<!doctype html>
<html><head><title>Components</title><script>var site = "head";</script></head>
<body>
<header class="md-header"><a href="/">Docs home</a></header>
<nav class="md-nav"><ul><li><a href="/a/">Sidebar link</a></li></ul></nav>
<main><div class="md-content">
<article class="md-content__inner md-typeset">{article}</article>
</div></main>
<footer class="md-footer"><p>Footer text</p></footer>
</body></html>"""


def _attribute_row(name: str, description: str) -> str:
    return (
        f"<tr><td>{name}</td><td>float</td><td>MW</td><td>0.</td>"
        f"<td>{description}</td><td>Output</td></tr>"
    )


def test_takes_only_the_article() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<a href="https://example.test/edit" title="Edit this page" '
            'class="md-content__button md-icon"><svg><path d="M1"/></svg></a>'
            "<p>Article text.</p>"
            '<aside class="md-source-file"><span class="md-source-file__fact">'
            "Last update 2026-01-01</span></aside>"
        )
    )

    # Then
    assert markdown == "Article text.", "only the article's own text is kept"


def test_takes_the_body_when_there_is_no_article() -> None:
    # Given
    html = "<html><head><title>Title</title></head><body><p>Body text.</p></body></html>"

    # When
    markdown = article_markdown(html)

    # Then
    assert markdown == "Body text.", "the body stands in for a missing article"


def test_takes_the_whole_input_when_there_is_no_article_or_body() -> None:
    # When
    markdown = article_markdown("<p>One.</p><p>Two.</p>")

    # Then
    assert markdown == "One.\n\nTwo."


def test_headings_keep_their_anchors_without_permalinks() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<h1 id="generator">Generator<a class="headerlink" href="#generator" '
            'title="Permanent link">&para;</a></h1>'
            '<h3 id="the-p-nom-attribute">The <code>p_nom</code> attribute'
            '<a class="headerlink" href="#the-p-nom-attribute">¶</a></h3>'
            "<h6>No anchor</h6>"
        )
    )

    # Then
    assert markdown.split("\n\n") == [
        "# Generator {#generator}",
        "### The `p_nom` attribute {#the-p-nom-attribute}",
        "###### No anchor",
    ]
    assert "¶" not in markdown, "permalink anchors are dropped"


def test_skips_scripts_styles_icons_forms_and_navigation() -> None:
    # When
    markdown = article_markdown(
        _page(
            "<script>alert('x')</script><style>p { color: red; }</style>"
            '<svg viewBox="0 0 24 24"><title>icon</title><path d="M1"/></svg>'
            '<nav class="md-nav--secondary"><a href="#a">Table of contents</a></nav>'
            '<form><input type="text" value="query"><button>Search</button></form>'
            '<img src="plot.png" alt="A plot">'
            "<p>Kept.</p>"
        )
    )

    # Then
    assert markdown == "Kept.", "scripts, styles, icons, forms, images and navigation are skipped"


def test_paragraphs_are_collapsed_unescaped_and_one_blank_line_apart() -> None:
    # When
    markdown = article_markdown(
        _page(
            "<p>Costs   are\n   given in\t&euro;/MWh &amp; more.</p>\n\n\n"
            "<div>\n  <p>Second &lt;paragraph&gt;.</p>\n</div>"
        )
    )

    # Then
    assert markdown == "Costs are given in €/MWh & more.\n\nSecond <paragraph>."


def test_inline_markup_keeps_its_text_and_code_gets_backticks() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<p>Set <a href="../x/"><code>p_nom_extendable</code></a> to <em>True</em>, '
            "see <strong>Capacity</strong> in CO<sub>2</sub> terms, a footnote"
            '<sup id="fnref:1"><a class="footnote-ref" href="#fn:1">1</a></sup>.</p>'
        )
    )

    # Then
    assert markdown == (
        "Set `p_nom_extendable` to True, see Capacity in CO2 terms, a footnote1."
    ), "links, emphasis, sub and sup keep only their text"


def test_highlighted_code_becomes_a_verbatim_fenced_block() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<div class="language-python highlight"><pre><span></span><code>'
            '<span class="n">n</span><span class="o">.</span>'
            '<span class="n">optimize</span><span class="p">(</span>'
            '<span class="n">solver_name</span><span class="o">=</span>'
            '<span class="s2">&quot;highs&quot;</span><span class="p">)</span>\n'
            "\n"
            '<span class="k">if</span> <span class="n">x</span>:\n'
            '    <span class="nb">print</span>(<span class="n">x</span>)\n'
            "</code></pre></div>"
        )
    )

    # Then
    assert markdown == '```\nn.optimize(solver_name="highs")\n\nif x:\n    print(x)\n```'


def test_highlight_table_gives_the_code_without_line_numbers() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<div class="highlight"><table class="highlighttable"><tr>'
            '<td class="linenos"><div class="linenodiv"><pre><span class="normal">1</span>\n'
            '<span class="normal">2</span></pre></div></td>'
            '<td class="code"><div><pre><span></span><code>'
            '<span class="kn">import</span> <span class="nn">pypsa</span>\n'
            '<span class="n">n</span> <span class="o">=</span> '
            '<span class="n">pypsa</span><span class="o">.</span>'
            '<span class="n">Network</span><span class="p">()</span>\n'
            "</code></pre></div></td></tr></table></div>"
        )
    )

    # Then
    assert markdown == "```\nimport pypsa\nn = pypsa.Network()\n```", (
        "a highlight table is code, not a data table, and loses its line numbers"
    )


def test_lists_are_one_block_with_nested_items_indented() -> None:
    # When
    markdown = article_markdown(
        _page(
            "<p>Steps:</p>"
            "<ul>\n<li>Add buses\n<ul><li>AC</li><li>DC</li></ul></li>\n"
            "<li><p>Add generators</p>"
            '<ol start="3"><li>Wind</li><li>Solar</li></ol></li>\n</ul>'
            "<ol><li>First</li><li>Second</li></ol>"
        )
    )

    # Then
    assert markdown.split("\n\n") == [
        "Steps:",
        "- Add buses\n  - AC\n  - DC\n- Add generators\n  3. Wind\n  4. Solar",
        "1. First\n2. Second",
    ], "each list is one block without blank lines"


def test_admonition_and_details_titles_become_bold_lines() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<div class="admonition note"><p class="admonition-title">When to use '
            "<code>Link</code> instead?</p><p>Use a link for conversion.</p></div>"
            '<details class="tip"><summary>Hint</summary><p>Try HiGHS first.</p></details>'
        )
    )

    # Then
    assert markdown.split("\n\n") == [
        "**When to use `Link` instead?**",
        "Use a link for conversion.",
        "**Hint**",
        "Try HiGHS first.",
    ]


def test_tab_labels_become_bold_lines_before_their_bodies() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<div class="tabbed-set tabbed-alternate" data-tabs="1:2">'
            '<input checked id="__tabbed_1_1" name="__tabbed_1" type="radio">'
            '<input id="__tabbed_1_2" name="__tabbed_1" type="radio">'
            '<div class="tabbed-labels"><label for="__tabbed_1_1">HiGHS</label>'
            '<label for="__tabbed_1_2">Gurobi</label></div>'
            '<div class="tabbed-content">'
            '<div class="tabbed-block"><p>Open source.</p></div>'
            '<div class="tabbed-block"><p>Commercial.</p></div>'
            "</div></div>"
        )
    )

    # Then
    assert markdown.split("\n\n") == ["**HiGHS**", "Open source.", "**Gurobi**", "Commercial."]


def test_math_keeps_its_tex() -> None:
    # When
    markdown = article_markdown(
        _page(
            '<p>The status <span class="arithmatex">\\(u_{n,t} \\in \\{0,1\\}\\)</span> '
            "is binary.</p>"
            '<div class="arithmatex">\\[\\sum_{t} g_{n,t} \\leq \\hat{g}_{n}\\]</div>'
        )
    )

    # Then
    assert markdown.split("\n\n") == [
        "The status \\(u_{n,t} \\in \\{0,1\\}\\) is binary.",
        "\\[\\sum_{t} g_{n,t} \\leq \\hat{g}_{n}\\]",
    ]


def test_table_rows_become_paragraphs_of_header_cell_pairs() -> None:
    # When
    markdown = article_markdown(
        _page(
            f"<table>{ATTRIBUTE_HEADER}<tbody>"
            + _attribute_row("p_nom_opt", "Optimised nominal capacity.")
            + "<tr><td>p_nom</td><td>float</td><td></td><td>0</td>"
            "<td>Limits <code>p</code> in optimization.</td><td>Input</td></tr>"
            "</tbody></table>"
        )
    )

    # Then
    assert markdown.split("\n\n") == [
        "attribute: p_nom_opt; type: float; unit: MW; default: 0.; "
        "description: Optimised nominal capacity.; status: Output",
        "attribute: p_nom; type: float; default: 0; "
        "description: Limits `p` in optimization.; status: Input",
    ], "each row is a paragraph, empty cells are left out, and inline code keeps its backticks"
    assert "|" not in markdown, "no pipe table"


def test_table_without_header_joins_its_cells() -> None:
    # When
    markdown = article_markdown(
        _page("<table><tr><td>bus</td><td>string</td></tr><tr><td>p</td><td></td></tr></table>")
    )

    # Then
    assert markdown == "bus; string\n\np"


def test_text_that_would_read_as_a_heading_or_fence_is_escaped() -> None:
    # When
    markdown = article_markdown(_page("<p># not a heading</p><p>```not a fence</p>"))

    # Then
    assert markdown == "\\# not a heading\n\n\\```not a fence", (
        "a paragraph never starts a heading or a code fence for chunk_markdown"
    )


def test_output_has_no_repeated_blank_lines_or_trailing_whitespace() -> None:
    # When
    markdown = article_markdown(
        _page(
            "<p>One.   </p>\n\n\n<div>   </div><p></p>\n"
            "<pre><code>x = 1   \n\n\n\ny = 2\n</code></pre>\n<p>Two.</p>\n\n"
        )
    )

    # Then
    assert "\n\n\n" not in markdown, "no run of more than one blank line"
    assert all(line == line.rstrip() for line in markdown.split("\n")), "no trailing whitespace"
    assert markdown == markdown.strip(), "no leading or trailing blank lines"


def test_a_long_attribute_table_chunks_between_whole_rows() -> None:
    # Given
    names = [f"attribute_{index:02d}" for index in range(40)]
    rows = "".join(
        _attribute_row(name, f"A description of {name} that takes a few words.") for name in names
    )
    html = _page(
        '<h2 id="attributes">Attributes<a class="headerlink" href="#attributes">¶</a></h2>'
        f"<table>{ATTRIBUTE_HEADER}<tbody>{rows}</tbody></table>"
    )

    # When
    chunks = chunk_markdown(article_markdown(html))

    # Then
    assert len(chunks) > 1, "a 40-row table spans several chunks"
    assert all(chunk.anchor == "attributes" for chunk in chunks), "every chunk keeps the anchor"
    assert all(len(chunk.content) <= MAX_CHUNK_CHARS + len("Attributes\n\n") for chunk in chunks)
    found = [
        name
        for chunk in chunks
        for name in re.findall(r"attribute: (attribute_\d+);", chunk.content)
    ]
    assert found == names, "every row lands in one chunk, in order"
    for chunk in chunks:
        for line in chunk.content.split("\n\n")[1:]:
            assert line.startswith("attribute: ") and line.endswith("status: Output"), (
                "no row is cut"
            )
