# Ingestion limits (for the README "Known limitations")

PDF text

- Scanned/image-only PDFs are rejected ("No text layer found. Scanned PDFs aren't supported yet."). No OCR (D4).
- Password-protected and corrupt PDFs are rejected with specific messages; nothing is stored.
- A PDF averaging fewer than 25 visible characters per page is treated as scanned (or empty if it has no images).
- A PDF that mixes text pages and scanned pages is accepted; the scanned pages contribute no text.
- Pages are processed one at a time; the extracted text for the whole document is held in memory.

Tables (heuristic, no ML)

- Detected from text positions: rows by y, columns by x-bands; needs >= 3 rows of >= 2 short cells (avg <= 28 chars).
- Right-aligned numeric columns are supported. Merged/spanning cells go into the first covered column; multi-line cells become several rows.
- Rotated tables, tables drawn as images, and tables inside multi-column layouts are not detected.
- Tables with long prose cells are treated as text.
- Multi-page tables are linked only when the table reaches the page bottom and the next page starts with a table of equal column count; the header row is carried over.
- Two-column prose is read left column then right (needs >= 6 lines to detect the gutter). Other complex layouts may interleave.
- Headers are the first row unless it contains numbers.

Chunking

- ~400-token chunks, 50-token overlap, hard cap 480 (model limit 512 incl. "passage: " prefix and special tokens).
- Chunks never span pages or section changes. A table row is never split unless one row alone exceeds the cap.
- Tables repeat the header in every chunk; no overlap for tables.

Added after QA wave 1

- Key/value forms (rows with `Label:` cells) and table-of-contents lines (`1. Introduction | 3`, dot leaders) are kept as prose, not tables.
- Tables whose cells are long prose (contract clause tables, avg > 28 chars/cell) are still read as plain text without `|` separators, and wrapped continuation lines are not tied to their row. Distinguishing them from two-column prose needs layout cues we do not use yet.
