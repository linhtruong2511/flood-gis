from __future__ import annotations

from datetime import date, datetime
import io
from typing import Any

from docx import Document
from docx.enum.section import WD_ORIENT, WD_SECTION
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Mm, Pt, RGBColor
from django.utils import timezone

from flood.models import FinalizedReport

EVENT_TYPE_LABELS: dict[str, str] = {
    "RAIN": "Mưa lớn",
    "STORM": "Bão",
    "HIGH_TIDE": "Triều cường",
    "FLOOD": "Lũ lụt",
}

FONT_NAME = "Times New Roman"
BLACK = RGBColor(0, 0, 0)
PORTRAIT_USABLE_DXA = 9355
LANDSCAPE_USABLE_DXA = 14570


def _set_run_font(
    run,
    *,
    size_pt: float = 13.5,
    bold: bool = False,
    italic: bool = False,
    color: RGBColor = BLACK,
) -> None:
    run.font.name = FONT_NAME
    run.font.size = Pt(size_pt)
    run.bold = bold
    run.italic = italic
    run.font.color.rgb = color
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rFonts.set(qn(attr), FONT_NAME)


def _configure_normal_style(doc: Document) -> None:
    style = doc.styles["Normal"]
    style.font.name = FONT_NAME
    style.font.size = Pt(13.5)
    style.font.color.rgb = BLACK
    rPr = style.element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    for attr in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rFonts.set(qn(attr), FONT_NAME)


def _set_cell_width_dxa(cell, width_dxa: int) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    tcW = tcPr.find(qn("w:tcW"))
    if tcW is None:
        tcW = OxmlElement("w:tcW")
        tcPr.append(tcW)
    tcW.set(qn("w:w"), str(width_dxa))
    tcW.set(qn("w:type"), "dxa")


def _configure_fixed_table_widths(table, col_widths_dxa: list[int]) -> None:
    total_dxa = sum(col_widths_dxa)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False

    tblPr = table._tbl.tblPr
    tblW = tblPr.find(qn("w:tblW"))
    if tblW is None:
        tblW = OxmlElement("w:tblW")
        tblPr.append(tblW)
    tblW.set(qn("w:w"), str(total_dxa))
    tblW.set(qn("w:type"), "dxa")

    tblLayout = tblPr.find(qn("w:tblLayout"))
    if tblLayout is None:
        tblLayout = OxmlElement("w:tblLayout")
        tblPr.append(tblLayout)
    tblLayout.set(qn("w:type"), "fixed")

    tblGrid = table._tbl.tblGrid
    for old_col in list(tblGrid):
        tblGrid.remove(old_col)
    for w in col_widths_dxa:
        gridCol = OxmlElement("w:gridCol")
        gridCol.set(qn("w:w"), str(w))
        tblGrid.append(gridCol)

    for row in table.rows:
        for idx, w in enumerate(col_widths_dxa):
            _set_cell_width_dxa(row.cells[idx], w)


def _set_table_borders_none(table) -> None:
    tblPr = table._tbl.tblPr
    borders = tblPr.find(qn("w:tblBorders"))
    if borders is not None:
        tblPr.remove(borders)
    tblPr.append(
        parse_xml(
            f"""
            <w:tblBorders {nsdecls('w')}>
                <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>
                <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>
            </w:tblBorders>
            """
        )
    )


def _set_table_thin_black_borders(table) -> None:
    tblPr = table._tbl.tblPr
    borders = tblPr.find(qn("w:tblBorders"))
    if borders is not None:
        tblPr.remove(borders)
    tblPr.append(
        parse_xml(
            f"""
            <w:tblBorders {nsdecls('w')}>
                <w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>
                <w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>
                <w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>
                <w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>
                <w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>
                <w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>
            </w:tblBorders>
            """
        )
    )


def _set_cell_shading(cell, fill_hex: str) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    shd = tcPr.find(qn("w:shd"))
    if shd is not None:
        tcPr.remove(shd)
    tcPr.append(
        parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    )


def _set_cell_margins(cell, *, top_dxa: int = 60, bottom_dxa: int = 60, left_dxa: int = 80, right_dxa: int = 80) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = tcPr.find(qn("w:tcMar"))
    if tcMar is not None:
        tcPr.remove(tcMar)
    tcPr.append(
        parse_xml(
            f"""
            <w:tcMar {nsdecls('w')}>
                <w:top w:w="{top_dxa}" w:type="dxa"/>
                <w:left w:w="{left_dxa}" w:type="dxa"/>
                <w:bottom w:w="{bottom_dxa}" w:type="dxa"/>
                <w:right w:w="{right_dxa}" w:type="dxa"/>
            </w:tcMar>
            """
        )
    )


def _set_row_cant_split(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:cantSplit")) is None:
        trPr.append(OxmlElement("w:cantSplit"))


def _set_row_tbl_header(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:tblHeader")) is None:
        trPr.append(OxmlElement("w:tblHeader"))


def _add_short_bottom_rule(container, *, indent_cm: float = 1.6, space_after_pt: float = 3.0) -> None:
    p = container.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.left_indent = Cm(indent_cm)
    p.paragraph_format.right_indent = Cm(indent_cm)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(space_after_pt)
    p.paragraph_format.line_spacing = 1.0
    run = p.add_run("")
    _set_run_font(run, size_pt=2)
    pPr = p._p.get_or_add_pPr()
    pPr.append(
        parse_xml(
            f"""
            <w:pBdr {nsdecls('w')}>
                <w:bottom w:val="single" w:sz="6" w:space="1" w:color="000000"/>
            </w:pBdr>
            """
        )
    )


def _add_page_number_footer(section, *, hide_first_page: bool) -> None:
    section.different_first_page_header_footer = hide_first_page
    footer = section.footer
    footer.is_linked_to_previous = False
    p = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)

    r_begin = p.add_run()
    _set_run_font(r_begin, size_pt=13)
    fld_begin = OxmlElement("w:fldChar")
    fld_begin.set(qn("w:fldCharType"), "begin")
    r_begin._r.append(fld_begin)

    r_instr = p.add_run()
    _set_run_font(r_instr, size_pt=13)
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = " PAGE "
    r_instr._r.append(instr)

    r_sep = p.add_run()
    _set_run_font(r_sep, size_pt=13)
    fld_sep = OxmlElement("w:fldChar")
    fld_sep.set(qn("w:fldCharType"), "separate")
    r_sep._r.append(fld_sep)

    r_val = p.add_run("1")
    _set_run_font(r_val, size_pt=13)

    r_end = p.add_run()
    _set_run_font(r_end, size_pt=13)
    fld_end = OxmlElement("w:fldChar")
    fld_end.set(qn("w:fldCharType"), "end")
    r_end._r.append(fld_end)


def _apply_portrait_page_setup(section) -> None:
    section.orientation = WD_ORIENT.PORTRAIT
    section.page_width = Mm(210)
    section.page_height = Mm(297)
    section.top_margin = Mm(20)
    section.bottom_margin = Mm(20)
    section.left_margin = Mm(30)
    section.right_margin = Mm(15)


def _apply_landscape_page_setup(section) -> None:
    section.orientation = WD_ORIENT.LANDSCAPE
    section.page_width = Mm(297)
    section.page_height = Mm(210)
    section.top_margin = Mm(15)
    section.bottom_margin = Mm(15)
    section.left_margin = Mm(25)
    section.right_margin = Mm(15)


def format_nd30_date(issued_date: date | datetime | str | None, location_name: str = "") -> str:
    """Định dạng ngày tháng theo Nghị định 30/2020/NĐ-CP (thêm số 0 cho ngày 1..9 và tháng 1, 2)."""
    parsed: date | None = None
    if isinstance(issued_date, datetime):
        parsed = timezone.localtime(issued_date).date() if timezone.is_aware(issued_date) else issued_date.date()
    elif isinstance(issued_date, date):
        parsed = issued_date
    elif isinstance(issued_date, str) and issued_date.strip():
        try:
            parsed = date.fromisoformat(issued_date.strip()[:10])
        except ValueError:
            parsed = None

    if parsed is None:
        parsed = timezone.localdate()

    day_str = f"{parsed.day:02d}"
    month_str = f"{parsed.month:02d}" if parsed.month in (1, 2) else str(parsed.month)
    loc = (location_name or "").strip()
    if loc:
        return f"{loc}, ngày {day_str} tháng {month_str} năm {parsed.year}"
    return f"Ngày {day_str} tháng {month_str} năm {parsed.year}"


def _format_num(value: Any, decimals: int = 2) -> str:
    if value is None or value == "":
        return "0"
    try:
        num = float(value)
    except (TypeError, ValueError):
        return str(value)
    if decimals == 0 or num.is_integer():
        return f"{int(round(num)):,}".replace(",", ".")
    formatted = f"{num:,.{decimals}f}"
    # Chuyển 1,234.56 -> 1.234,56 chuẩn hiển thị Việt Nam
    return formatted.replace(",", "X").replace(".", ",").replace("X", ".")


def _format_dt_vn(value: str | datetime | None) -> str:
    if not value:
        return "—"
    dt: datetime | None = None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        try:
            dt = datetime.fromisoformat(value)
        except ValueError:
            return value
    if dt is None:
        return "—"
    if timezone.is_aware(dt):
        dt = timezone.localtime(dt)
    return dt.strftime("%d/%m/%Y %H:%M")


def _add_body_paragraph(
    doc: Document,
    text: str,
    *,
    bold: bool = False,
    italic: bool = False,
    first_line_cm: float = 1.27,
    size_pt: float = 13.5,
    space_before_pt: float = 0,
    space_after_pt: float = 6,
    align: WD_ALIGN_PARAGRAPH = WD_ALIGN_PARAGRAPH.JUSTIFY,
):
    p = doc.add_paragraph()
    p.alignment = align
    p.paragraph_format.first_line_indent = Cm(first_line_cm)
    p.paragraph_format.line_spacing = 1.2
    p.paragraph_format.space_before = Pt(space_before_pt)
    p.paragraph_format.space_after = Pt(space_after_pt)
    run = p.add_run(text)
    _set_run_font(run, size_pt=size_pt, bold=bold, italic=italic)
    return p


def _add_section_heading(doc: Document, title: str) -> None:
    _add_body_paragraph(
        doc,
        title,
        bold=True,
        first_line_cm=0.0,
        size_pt=13.5,
        space_before_pt=10,
        space_after_pt=4,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )


def _add_multiline_paragraphs(doc: Document, text: str, *, empty_fallback: str) -> None:
    cleaned = (text or "").strip()
    if not cleaned:
        _add_body_paragraph(doc, empty_fallback)
        return
    blocks = [line.strip() for line in cleaned.splitlines() if line.strip()]
    for line in blocks:
        _add_body_paragraph(doc, line)


def _build_table_spec(
    report: FinalizedReport,
    *,
    usable_dxa: int,
) -> tuple[list[str], list[int], list[str], list[list[str]], list[str] | None]:
    """Chuẩn bị tiêu đề cột, độ rộng DXA, căn lề, dữ liệu dòng và dòng tổng hợp theo 4 loại báo cáo."""
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    rows_data = snapshot.get("rows") or []
    summary = snapshot.get("summary") or {}
    rtype = report.report_type

    if rtype == FinalizedReport.ReportType.BY_ADMIN_UNIT:
        headers = [
            "STT",
            "Đơn vị hành chính",
            "Tỉnh/TP",
            "Số vùng",
            "DT đơn vị (ha)",
            "DT ngập (ha)",
            "Tỷ lệ (%)",
            "Sâu max (cm)",
            "Giờ ngập",
            "Nhẹ / TB / Nặng / R.nặng",
        ]
        ratios = [0.055, 0.165, 0.125, 0.070, 0.105, 0.105, 0.080, 0.085, 0.080, 0.130]
        aligns = ["C", "L", "L", "R", "R", "R", "R", "R", "R", "C"]
        table_rows: list[list[str]] = []
        for idx, r in enumerate(rows_data, start=1):
            sev = r.get("severity_counts") or {}
            sev_txt = (
                f"{sev.get('LIGHT', 0)} / {sev.get('MODERATE', 0)} / "
                f"{sev.get('SEVERE', 0)} / {sev.get('EXTREME', 0)}"
            )
            table_rows.append(
                [
                    str(idx),
                    str(r.get("unit_name") or "—"),
                    str(r.get("province_name") or "—"),
                    _format_num(r.get("zone_count"), 0),
                    _format_num(r.get("unit_area_ha"), 2),
                    _format_num(r.get("flooded_area_ha"), 2),
                    _format_num(r.get("flooded_ratio_pct"), 2),
                    _format_num(r.get("max_depth_cm"), 0),
                    _format_num(r.get("total_flood_hours"), 1),
                    sev_txt,
                ]
            )
        sum_sev = summary.get("severity_counts") or {}
        total_row = [
            "",
            "Tổng hợp (đã gộp trùng)",
            f"{summary.get('total_admin_units', len(rows_data))} ĐV",
            _format_num(summary.get("total_zones"), 0),
            _format_num(summary.get("scope_area_ha"), 2),
            _format_num(summary.get("total_flooded_area_ha"), 2),
            _format_num(summary.get("flooded_ratio_pct"), 2),
            _format_num(summary.get("max_depth_cm"), 0),
            _format_num(summary.get("total_flood_hours"), 1),
            (
                f"{sum_sev.get('LIGHT', 0)} / {sum_sev.get('MODERATE', 0)} / "
                f"{sum_sev.get('SEVERE', 0)} / {sum_sev.get('EXTREME', 0)}"
            ),
        ]
    elif rtype == FinalizedReport.ReportType.BY_FLOOD_EVENT:
        headers = [
            "STT",
            "Mã / Tên đợt ngập",
            "Loại",
            "Số vùng",
            "Sâu max (cm)",
            "DT ngập (ha)",
            "Số xã",
            "Đường ngập (đoạn / km)",
            "Công trình",
            "POI",
        ]
        ratios = [0.055, 0.215, 0.085, 0.075, 0.085, 0.11, 0.065, 0.145, 0.09, 0.075]
        aligns = ["C", "L", "C", "R", "R", "R", "R", "R", "R", "R"]
        table_rows = []
        for idx, r in enumerate(rows_data, start=1):
            ev_label = f"{r.get('event_code') or ''} — {r.get('event_name') or ''}".strip(" —")
            ev_type = EVENT_TYPE_LABELS.get(r.get("event_type") or "", r.get("event_type") or "—")
            roads_txt = (
                f"{_format_num(r.get('affected_roads_count'), 0)} / "
                f"{_format_num(r.get('flooded_roads_km'), 2)}"
            )
            table_rows.append(
                [
                    str(idx),
                    ev_label,
                    ev_type,
                    _format_num(r.get("zone_count"), 0),
                    _format_num(r.get("max_depth_cm"), 0),
                    _format_num(r.get("total_area_ha"), 2),
                    _format_num(r.get("affected_communes_count"), 0),
                    roads_txt,
                    _format_num(r.get("affected_buildings_count"), 0),
                    _format_num(r.get("affected_pois_count"), 0),
                ]
            )
        total_row = [
            "",
            "Tổng hợp toàn kỳ (đã gộp trùng)",
            f"{summary.get('total_events', len(rows_data))} đợt",
            _format_num(summary.get("total_zones"), 0),
            _format_num(summary.get("max_depth_cm"), 0),
            _format_num(summary.get("total_area_ha"), 2),
            _format_num(summary.get("affected_communes_count"), 0),
            (
                f"{_format_num(summary.get('affected_roads_count'), 0)} / "
                f"{_format_num(summary.get('flooded_roads_km'), 2)}"
            ),
            _format_num(summary.get("affected_buildings_count"), 0),
            _format_num(summary.get("affected_pois_count"), 0),
        ]
    elif rtype == FinalizedReport.ReportType.REPEATED_FLOOD:
        headers = [
            "STT",
            "Mã đơn vị",
            "Đơn vị hành chính",
            "Tỉnh/Thành phố",
            "DT đơn vị (ha)",
            "DT lặp lại (ha)",
            "Tỷ lệ (%)",
            "Số đợt chồng max",
        ]
        ratios = [0.06, 0.11, 0.22, 0.16, 0.13, 0.13, 0.09, 0.10]
        aligns = ["C", "C", "L", "L", "R", "R", "R", "R"]
        table_rows = []
        for idx, r in enumerate(rows_data, start=1):
            table_rows.append(
                [
                    str(idx),
                    str(r.get("unit_code") or "—"),
                    str(r.get("unit_name") or "—"),
                    str(r.get("province_name") or "—"),
                    _format_num(r.get("unit_area_ha"), 2),
                    _format_num(r.get("repeated_area_ha"), 2),
                    _format_num(r.get("repeated_ratio_pct"), 2),
                    _format_num(r.get("max_overlap_events"), 0),
                ]
            )
        total_row = [
            "",
            "",
            f"Tổng hợp (≥ {summary.get('min_events', 2)} đợt)",
            f"{summary.get('affected_admin_units_count', len(rows_data))} ĐV",
            "—",
            _format_num(summary.get("total_repeated_area_ha"), 2),
            "—",
            _format_num(summary.get("max_overlap_events"), 0),
        ]
    else:  # MONTHLY_TREND
        headers = [
            "STT",
            "Tháng",
            "Số vùng ngập",
            "Số đợt ngập",
            "Độ sâu lớn nhất (cm)",
            "Diện tích ngập đã gộp (ha)",
        ]
        ratios = [0.08, 0.24, 0.16, 0.16, 0.18, 0.18]
        aligns = ["C", "L", "R", "R", "R", "R"]
        table_rows = []
        for idx, r in enumerate(rows_data, start=1):
            table_rows.append(
                [
                    str(idx),
                    str(r.get("month_label") or r.get("month") or "—"),
                    _format_num(r.get("zone_count"), 0),
                    _format_num(r.get("event_count"), 0),
                    _format_num(r.get("max_depth_cm"), 0),
                    _format_num(r.get("flooded_area_ha"), 2),
                ]
            )
        total_row = [
            "",
            "Tổng hợp toàn kỳ (đã gộp trùng)",
            _format_num(summary.get("total_zones"), 0),
            f"{summary.get('total_months', len(rows_data))} tháng",
            "—",
            _format_num(summary.get("total_union_area_ha"), 2),
        ]

    widths = [int(usable_dxa * r) for r in ratios]
    widths[-1] += usable_dxa - sum(widths)
    return headers, widths, aligns, table_rows, total_row


def _render_report_data_table(doc: Document, report: FinalizedReport, *, usable_dxa: int) -> None:
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    rows_data = snapshot.get("rows") or []
    notice = snapshot.get("notice")

    if not rows_data:
        _add_body_paragraph(
            doc,
            notice or "Không có dòng số liệu chi tiết trong phiên bản báo cáo này.",
            italic=True,
        )
        return

    headers, widths, aligns, body_rows, total_row = _build_table_spec(
        report, usable_dxa=usable_dxa
    )

    table = doc.add_table(rows=1 + len(body_rows) + (1 if total_row else 0), cols=len(headers))
    _set_table_thin_black_borders(table)
    _configure_fixed_table_widths(table, widths)

    align_map = {
        "L": WD_ALIGN_PARAGRAPH.LEFT,
        "C": WD_ALIGN_PARAGRAPH.CENTER,
        "R": WD_ALIGN_PARAGRAPH.RIGHT,
    }

    table_font_pt = 10.0 if usable_dxa <= PORTRAIT_USABLE_DXA and len(headers) >= 9 else 11.0
    cell_lr_dxa = 45 if usable_dxa <= PORTRAIT_USABLE_DXA and len(headers) >= 9 else 65

    # Dòng tiêu đề
    hdr_row = table.rows[0]
    _set_row_tbl_header(hdr_row)
    _set_row_cant_split(hdr_row)
    for col_idx, header_text in enumerate(headers):
        cell = hdr_row.cells[col_idx]
        cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        _set_cell_shading(cell, "F1F5F9")
        _set_cell_margins(cell, top_dxa=65, bottom_dxa=65, left_dxa=cell_lr_dxa, right_dxa=cell_lr_dxa)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.08
        run = p.add_run(header_text)
        _set_run_font(run, size_pt=table_font_pt, bold=True)

    # Các dòng dữ liệu
    for row_idx, row_vals in enumerate(body_rows, start=1):
        row = table.rows[row_idx]
        _set_row_cant_split(row)
        for col_idx, val in enumerate(row_vals):
            cell = row.cells[col_idx]
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            _set_cell_margins(cell, top_dxa=50, bottom_dxa=50, left_dxa=cell_lr_dxa, right_dxa=cell_lr_dxa)
            p = cell.paragraphs[0]
            p.alignment = align_map[aligns[col_idx]]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.08
            run = p.add_run(val)
            _set_run_font(run, size_pt=table_font_pt, bold=False)

    # Dòng tổng hợp
    if total_row:
        trow = table.rows[-1]
        _set_row_cant_split(trow)
        for col_idx, val in enumerate(total_row):
            cell = trow.cells[col_idx]
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            _set_cell_shading(cell, "F8FAFC")
            _set_cell_margins(cell, top_dxa=60, bottom_dxa=60, left_dxa=cell_lr_dxa, right_dxa=cell_lr_dxa)
            p = cell.paragraphs[0]
            p.alignment = align_map[aligns[col_idx]]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.08
            run = p.add_run(val)
            _set_run_font(run, size_pt=table_font_pt, bold=True)


def _render_kpi_summary_paragraphs(doc: Document, report: FinalizedReport) -> None:
    """Hiển thị tóm tắt số liệu KPI lấy trực tiếp từ result_snapshot['summary'] bất biến."""
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    summary = snapshot.get("summary") or {}
    rtype = report.report_type

    if not summary:
        _add_body_paragraph(doc, "Không có số liệu tổng hợp trong phiên bản báo cáo.")
        return

    if rtype == FinalizedReport.ReportType.BY_ADMIN_UNIT:
        sev = summary.get("severity_counts") or {}
        lines = [
            (
                f"Toàn phạm vi báo cáo ghi nhận {summary.get('total_zones', 0)} vùng ngập "
                f"tại {summary.get('total_admin_units', 0)} đơn vị hành chính, với tổng diện tích "
                f"ngập đã gộp trùng là {_format_num(summary.get('total_flooded_area_ha'), 2)} ha "
                f"trên tổng diện tích {_format_num(summary.get('scope_area_ha'), 2)} ha "
                f"(tỷ lệ ngập {_format_num(summary.get('flooded_ratio_pct'), 2)}%)."
            ),
            (
                f"Độ sâu ngập lớn nhất đạt {_format_num(summary.get('max_depth_cm'), 0)} cm, "
                f"tổng thời gian ngập tích lũy {_format_num(summary.get('total_flood_hours'), 1)} giờ; "
                f"phân bố theo mức độ gồm {sev.get('LIGHT', 0)} vùng nhẹ, "
                f"{sev.get('MODERATE', 0)} vùng trung bình, {sev.get('SEVERE', 0)} vùng nặng và "
                f"{sev.get('EXTREME', 0)} vùng rất nặng."
            ),
        ]
    elif rtype == FinalizedReport.ReportType.BY_FLOOD_EVENT:
        lines = [
            (
                f"Kỳ báo cáo thống kê {summary.get('total_events', 0)} đợt/nhóm ngập với "
                f"{summary.get('total_zones', 0)} vùng ngập; tổng diện tích ngập đã gộp trùng đạt "
                f"{_format_num(summary.get('total_area_ha'), 2)} ha, độ sâu ngập lớn nhất "
                f"{_format_num(summary.get('max_depth_cm'), 0)} cm."
            ),
            (
                f"Thiệt hại hạ tầng ghi nhận {summary.get('affected_communes_count', 0)} xã/phường bị ảnh hưởng, "
                f"{summary.get('affected_roads_count', 0)} đoạn đường ngập "
                f"(tổng chiều dài {_format_num(summary.get('flooded_roads_km'), 2)} km), "
                f"{summary.get('affected_buildings_count', 0)} công trình và "
                f"{summary.get('affected_pois_count', 0)} địa điểm quan trọng (POI) nằm trong vùng ngập."
            ),
        ]
    elif rtype == FinalizedReport.ReportType.REPEATED_FLOOD:
        lines = [
            (
                f"Phân tích chồng lớp từ {summary.get('min_events', 2)} đợt ngập trở lên "
                f"(trên tổng số {summary.get('total_event_buckets', 0)} đợt/lần ngập trong kỳ) "
                f"cho thấy tổng diện tích ngập lặp lại là "
                f"{_format_num(summary.get('total_repeated_area_ha'), 2)} ha."
            ),
            (
                f"Số đợt chồng lặp lớn nhất tại một vị trí đạt "
                f"{summary.get('max_overlap_events', 0)} đợt, ảnh hưởng đến "
                f"{summary.get('affected_admin_units_count', 0)} đơn vị hành chính."
            ),
        ]
    else:  # MONTHLY_TREND
        peak_month = summary.get("peak_month") or "—"
        lines = [
            (
                f"Theo dõi diễn biến trong {summary.get('total_months', 0)} tháng với "
                f"{summary.get('total_zones', 0)} vùng ngập, tổng diện tích ngập đã gộp trùng toàn kỳ đạt "
                f"{_format_num(summary.get('total_union_area_ha'), 2)} ha."
            ),
            (
                f"Thời điểm ngập cao điểm rơi vào {peak_month} với diện tích ngập đạt "
                f"{_format_num(summary.get('peak_area_ha'), 2)} ha."
            ),
        ]

    for line in lines:
        _add_body_paragraph(doc, line)


def _render_peak_overview_section(
    doc: Document,
    report: FinalizedReport,
    *,
    usable_dxa: int,
) -> None:
    """Hiển thị khối Tổng quan vùng ngập theo 2 thời điểm (Đỉnh lũ & Hiện tại) trong file Word."""
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    peak_overview = snapshot.get("peak_overview")
    if not isinstance(peak_overview, dict) or not peak_overview.get("rows"):
        return

    _add_body_paragraph(
        doc,
        "Tổng quan vùng ngập: Đối chiếu thời điểm Đỉnh lũ và Hiện tại",
        bold=True,
        first_line_cm=0.0,
        size_pt=13.0,
        space_before_pt=8,
        space_after_pt=3,
        align=WD_ALIGN_PARAGRAPH.LEFT,
    )
    _add_body_paragraph(
        doc,
        (
            f"Tổng số {peak_overview.get('total_zones', 0)} vùng ngập "
            f"({peak_overview.get('active_zones_count', 0)} vùng đang ngập, "
            f"{peak_overview.get('receded_zones_count', 0)} vùng đã rút): "
            f"tổng diện tích ngập gộp tại thời điểm Đỉnh lũ đạt "
            f"{_format_num(peak_overview.get('peak_total_area_ha'), 2)} ha "
            f"(độ sâu lớn nhất {_format_num(peak_overview.get('peak_max_depth_cm'), 0)} cm); "
            f"tại thời điểm Hiện tại còn "
            f"{_format_num(peak_overview.get('current_total_area_ha'), 2)} ha "
            f"(độ sâu lớn nhất {_format_num(peak_overview.get('current_max_depth_cm'), 0)} cm, "
            f"biến động {_format_num(peak_overview.get('area_change_ha'), 2)} ha / "
            f"{_format_num(peak_overview.get('area_change_pct'), 2)}%)."
        ),
    )

    headers = [
        "STT",
        "Mã vùng",
        "Đợt ngập",
        "Đỉnh lũ (DT / Sâu)",
        "Hiện tại (DT / Sâu)",
        "Thay đổi DT",
        "Trạng thái",
    ]
    ratios = [0.06, 0.14, 0.22, 0.18, 0.18, 0.12, 0.10]
    aligns = ["C", "L", "L", "R", "R", "R", "C"]
    widths = [int(usable_dxa * r) for r in ratios]
    widths[-1] += usable_dxa - sum(widths)

    rows_data = peak_overview.get("rows") or []
    table = doc.add_table(rows=1 + len(rows_data), cols=len(headers))
    _set_table_thin_black_borders(table)
    _configure_fixed_table_widths(table, widths)

    align_map = {
        "L": WD_ALIGN_PARAGRAPH.LEFT,
        "C": WD_ALIGN_PARAGRAPH.CENTER,
        "R": WD_ALIGN_PARAGRAPH.RIGHT,
    }
    font_pt = 10.0

    hdr_row = table.rows[0]
    _set_row_tbl_header(hdr_row)
    _set_row_cant_split(hdr_row)
    for col_idx, header_text in enumerate(headers):
        cell = hdr_row.cells[col_idx]
        cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        _set_cell_shading(cell, "F1F5F9")
        _set_cell_margins(cell, top_dxa=55, bottom_dxa=55, left_dxa=45, right_dxa=45)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        _set_run_font(p.add_run(header_text), size_pt=font_pt, bold=True)

    for idx, pr in enumerate(rows_data, start=1):
        row = table.rows[idx]
        _set_row_cant_split(row)
        peak_txt = (
            f"{_format_num(pr.get('peak_area_ha'), 2)} ha / "
            f"{_format_num(pr.get('peak_max_depth_cm'), 0)} cm"
        )
        curr_txt = (
            f"{_format_num(pr.get('current_area_ha'), 2)} ha / "
            f"{_format_num(pr.get('current_max_depth_cm'), 0)} cm"
        )
        chg_val = pr.get("area_change_ha") or 0
        chg_prefix = "+" if isinstance(chg_val, (int, float)) and chg_val > 0 else ""
        chg_txt = f"{chg_prefix}{_format_num(chg_val, 2)} ha ({chg_prefix}{_format_num(pr.get('area_change_pct'), 1)}%)"
        vals = [
            str(idx),
            str(pr.get("code") or "—"),
            str(pr.get("flood_event_name") or "—"),
            peak_txt,
            curr_txt,
            chg_txt,
            "Đang ngập" if pr.get("is_active") else "Đã rút",
        ]
        for col_idx, val in enumerate(vals):
            cell = row.cells[col_idx]
            cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            _set_cell_margins(cell, top_dxa=45, bottom_dxa=45, left_dxa=45, right_dxa=45)
            p = cell.paragraphs[0]
            p.alignment = align_map[aligns[col_idx]]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            _set_run_font(p.add_run(val), size_pt=font_pt, bold=False)


def build_report_docx(
    *,
    report: FinalizedReport,
    document_data: dict[str, Any],
    map_png_bytes: bytes | None = None,
    map_scale_text: str | None = None,
    peak_map_png_bytes: bytes | None = None,
    peak_map_scale_text: str | None = None,
    chart_png_bytes: bytes | None = None,
) -> bytes:
    """
    Sinh tệp Word (.docx) chuẩn thể thức văn bản hành chính Nghị định 30/2020/NĐ-CP
    từ phiên bản FinalizedReport bất biến và nội dung biên tập.
    """
    doc = Document()
    _configure_normal_style(doc)

    # Khổ A4 dọc chuẩn NĐ 30/2020/NĐ-CP + ẩn số trang ở trang 1
    first_section = doc.sections[0]
    _apply_portrait_page_setup(first_section)
    _add_page_number_footer(first_section, hide_first_page=True)

    parent_agency = (document_data.get("parent_agency") or "").strip()
    issuing_agency = (document_data.get("issuing_agency") or "").strip()
    doc_number = (document_data.get("doc_number") or "").strip()
    location_name = (document_data.get("location_name") or "").strip()
    issued_date = document_data.get("issued_date")
    doc_title = (document_data.get("doc_title") or "BÁO CÁO").strip().upper()
    subject = (document_data.get("subject") or "").strip()
    recipient_to = (document_data.get("recipient_to") or "").strip()
    opening_text = (document_data.get("opening_text") or "").strip()
    summary_comment = (document_data.get("summary_comment") or "").strip()
    recommendations = (document_data.get("recommendations") or "").strip()
    recipients_list = (document_data.get("recipients_list") or "").strip()
    signer_title = (document_data.get("signer_title") or "").strip()
    signer_name = (document_data.get("signer_name") or "").strip()
    include_map = bool(document_data.get("include_map", True))
    landscape_table = bool(document_data.get("landscape_table", False))
    include_chart = bool(document_data.get("include_chart", True))

    # 1. Bảng Quốc hiệu - Tiêu ngữ & Cơ quan ban hành (2 cột không viền, 9355 dxa)
    hdr_table = doc.add_table(rows=1, cols=2)
    _set_table_borders_none(hdr_table)
    _configure_fixed_table_widths(hdr_table, [3740, 5615])
    _set_row_cant_split(hdr_table.rows[0])

    left_cell = hdr_table.rows[0].cells[0]
    right_cell = hdr_table.rows[0].cells[1]
    _set_cell_margins(left_cell, top_dxa=0, bottom_dxa=0, left_dxa=40, right_dxa=40)
    _set_cell_margins(right_cell, top_dxa=0, bottom_dxa=0, left_dxa=40, right_dxa=40)

    # Cột trái: Cơ quan chủ quản, Cơ quan ban hành, gạch ngang, Số văn bản
    lp = left_cell.paragraphs[0]
    lp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    lp.paragraph_format.space_before = Pt(0)
    lp.paragraph_format.space_after = Pt(1)
    if parent_agency:
        r_parent = lp.add_run(parent_agency.upper())
        _set_run_font(r_parent, size_pt=12, bold=False)
        lp2 = left_cell.add_paragraph()
        lp2.alignment = WD_ALIGN_PARAGRAPH.CENTER
        lp2.paragraph_format.space_before = Pt(0)
        lp2.paragraph_format.space_after = Pt(2)
        r_issuing = lp2.add_run((issuing_agency or "ĐƠN VỊ BAN HÀNH").upper())
        _set_run_font(r_issuing, size_pt=12, bold=True)
    else:
        r_issuing = lp.add_run((issuing_agency or "ĐƠN VỊ BAN HÀNH").upper())
        _set_run_font(r_issuing, size_pt=12, bold=True)

    _add_short_bottom_rule(left_cell, indent_cm=1.3, space_after_pt=4)

    lp_num = left_cell.add_paragraph()
    lp_num.alignment = WD_ALIGN_PARAGRAPH.CENTER
    lp_num.paragraph_format.space_before = Pt(2)
    lp_num.paragraph_format.space_after = Pt(0)
    r_num = lp_num.add_run(f"Số: {doc_number or '....../BC'}")
    _set_run_font(r_num, size_pt=13, bold=False)

    # Cột phải: Quốc hiệu, Tiêu ngữ, gạch ngang, Địa danh & Ngày tháng năm
    rp1 = right_cell.paragraphs[0]
    rp1.alignment = WD_ALIGN_PARAGRAPH.CENTER
    rp1.paragraph_format.space_before = Pt(0)
    rp1.paragraph_format.space_after = Pt(1)
    r_qh = rp1.add_run("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM")
    _set_run_font(r_qh, size_pt=12, bold=True)

    rp2 = right_cell.add_paragraph()
    rp2.alignment = WD_ALIGN_PARAGRAPH.CENTER
    rp2.paragraph_format.space_before = Pt(0)
    rp2.paragraph_format.space_after = Pt(2)
    r_tn = rp2.add_run("Độc lập - Tự do - Hạnh phúc")
    _set_run_font(r_tn, size_pt=13, bold=True)

    _add_short_bottom_rule(right_cell, indent_cm=1.7, space_after_pt=4)

    rp_date = right_cell.add_paragraph()
    rp_date.alignment = WD_ALIGN_PARAGRAPH.CENTER
    rp_date.paragraph_format.space_before = Pt(2)
    rp_date.paragraph_format.space_after = Pt(0)
    r_date = rp_date.add_run(format_nd30_date(issued_date, location_name))
    _set_run_font(r_date, size_pt=13, italic=True)

    # 2. Tên loại văn bản & Trích yếu nội dung
    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title.paragraph_format.space_before = Pt(14)
    p_title.paragraph_format.space_after = Pt(2)
    _set_run_font(p_title.add_run(doc_title), size_pt=14, bold=True)

    if subject:
        p_subj = doc.add_paragraph()
        p_subj.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_subj.paragraph_format.space_before = Pt(0)
        p_subj.paragraph_format.space_after = Pt(3)
        _set_run_font(p_subj.add_run(subject), size_pt=13.5, bold=True)

    _add_short_bottom_rule(doc, indent_cm=5.5, space_after_pt=8)

    if recipient_to:
        rec_lines = [ln.strip() for ln in recipient_to.splitlines() if ln.strip()]
        if len(rec_lines) == 1:
            p_rec = doc.add_paragraph()
            p_rec.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_rec.paragraph_format.space_before = Pt(2)
            p_rec.paragraph_format.space_after = Pt(8)
            _set_run_font(p_rec.add_run(f"Kính gửi: {rec_lines[0]}"), size_pt=13.5)
        elif rec_lines:
            for idx, line in enumerate(rec_lines):
                p_rec = doc.add_paragraph()
                p_rec.alignment = WD_ALIGN_PARAGRAPH.LEFT
                p_rec.paragraph_format.left_indent = Cm(2.5)
                p_rec.paragraph_format.space_before = Pt(0)
                p_rec.paragraph_format.space_after = Pt(2 if idx < len(rec_lines) - 1 else 8)
                prefix = "Kính gửi: " if idx == 0 else "                "
                _set_run_font(p_rec.add_run(f"{prefix}{line}"), size_pt=13.5)

    # 3. Mục I. Thông tin chung và phạm vi báo cáo
    _add_section_heading(doc, "I. Thông tin chung và phạm vi báo cáo")
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    params_display = snapshot.get("parameters_display") or {}

    info_parts = [
        f"Mã hồ sơ thống kê: {report.code} (Phiên bản v{report.version_number}, "
        f"chốt lúc {_format_dt_vn(report.finalized_at)} bởi {report.finalized_by.username}).",
        f"Loại báo cáo: {params_display.get('report_type_label') or report.report_type}; "
        f"Cấp hành chính: {params_display.get('admin_level_label') or '—'}; "
        f"Phạm vi đơn vị: {params_display.get('scope_summary') or 'Toàn bộ khu vực quản lý'}.",
    ]
    if params_display.get("flood_event_label"):
        info_parts.append(f"Đợt ngập được thống kê: {params_display['flood_event_label']}.")
    if params_display.get("date_from") or params_display.get("date_to"):
        info_parts.append(
            f"Khoảng thời gian thống kê: từ {_format_dt_vn(params_display.get('date_from'))} "
            f"đến {_format_dt_vn(params_display.get('date_to'))}."
        )
    if params_display.get("repeated_min_events") is not None:
        info_parts.append(
            f"Ngưỡng phân tích ngập lặp lại: từ {params_display['repeated_min_events']} đợt trở lên."
        )

    for info in info_parts:
        _add_body_paragraph(doc, info)

    if opening_text:
        _add_multiline_paragraphs(doc, opening_text, empty_fallback="")

    # 4. Mục II. Kết quả thống kê thiệt hại
    _add_section_heading(doc, "II. Kết quả thống kê thiệt hại")
    _render_kpi_summary_paragraphs(doc, report)

    if landscape_table:
        land_section = doc.add_section(WD_SECTION.NEW_PAGE)
        _apply_landscape_page_setup(land_section)
        _add_page_number_footer(land_section, hide_first_page=False)
        _render_report_data_table(doc, report, usable_dxa=LANDSCAPE_USABLE_DXA)

        back_section = doc.add_section(WD_SECTION.NEW_PAGE)
        _apply_portrait_page_setup(back_section)
        _add_page_number_footer(back_section, hide_first_page=False)
    else:
        _render_report_data_table(doc, report, usable_dxa=PORTRAIT_USABLE_DXA)

    _render_peak_overview_section(doc, report, usable_dxa=PORTRAIT_USABLE_DXA)

    fig_idx = 1
    if (
        report.report_type == FinalizedReport.ReportType.MONTHLY_TREND
        and include_chart
        and chart_png_bytes
    ):
        p_chart = doc.add_paragraph()
        p_chart.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_chart.paragraph_format.space_before = Pt(8)
        p_chart.paragraph_format.space_after = Pt(3)
        p_chart.add_run().add_picture(io.BytesIO(chart_png_bytes), width=Cm(15.5))

        p_chart_cap = doc.add_paragraph()
        p_chart_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_chart_cap.paragraph_format.space_before = Pt(0)
        p_chart_cap.paragraph_format.space_after = Pt(8)
        _set_run_font(
            p_chart_cap.add_run(f"Hình {fig_idx}: Biểu đồ diễn biến diện tích ngập theo tháng"),
            size_pt=12,
            italic=True,
        )
        fig_idx += 1

    if include_map and peak_map_png_bytes:
        p_pmap = doc.add_paragraph()
        p_pmap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_pmap.paragraph_format.space_before = Pt(8)
        p_pmap.paragraph_format.space_after = Pt(3)
        p_pmap.add_run().add_picture(io.BytesIO(peak_map_png_bytes), width=Cm(16.0))

        pscale_suffix = f" (Tỷ lệ {peak_map_scale_text})" if peak_map_scale_text else ""
        p_pmap_cap = doc.add_paragraph()
        p_pmap_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_pmap_cap.paragraph_format.space_before = Pt(0)
        p_pmap_cap.paragraph_format.space_after = Pt(8)
        _set_run_font(
            p_pmap_cap.add_run(
                f"Hình {fig_idx}: Bản đồ ngập lụt thời điểm đỉnh lũ{pscale_suffix}"
            ),
            size_pt=12,
            italic=True,
        )
        fig_idx += 1

    if include_map and map_png_bytes:
        p_map = doc.add_paragraph()
        p_map.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_map.paragraph_format.space_before = Pt(8)
        p_map.paragraph_format.space_after = Pt(3)
        p_map.add_run().add_picture(io.BytesIO(map_png_bytes), width=Cm(16.0))

        scale_suffix = f" (Tỷ lệ {map_scale_text})" if map_scale_text else ""
        p_map_cap = doc.add_paragraph()
        p_map_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_map_cap.paragraph_format.space_before = Pt(0)
        p_map_cap.paragraph_format.space_after = Pt(8)
        _set_run_font(
            p_map_cap.add_run(
                f"Hình {fig_idx}: Bản đồ hiện trạng ngập lụt{scale_suffix}"
            ),
            size_pt=12,
            italic=True,
        )

    # 5. Mục III. Đánh giá, nhận xét
    _add_section_heading(doc, "III. Đánh giá, nhận xét")
    _add_multiline_paragraphs(
        doc,
        summary_comment,
        empty_fallback="Số liệu thống kê đã được rà soát, đối chiếu trên hệ thống GIS quản lý ngập lụt.",
    )

    # 6. Mục IV. Kiến nghị, đề xuất
    _add_section_heading(doc, "IV. Kiến nghị, đề xuất")
    _add_multiline_paragraphs(
        doc,
        recommendations,
        empty_fallback="Đề nghị các đơn vị liên quan tiếp tục theo dõi diễn biến ngập lụt và chủ động phương án ứng phó.",
    )

    # 7. Bảng kết thúc: Nơi nhận (trái) & Chữ ký, đóng dấu (phải)
    spacer = doc.add_paragraph()
    spacer.paragraph_format.space_before = Pt(8)
    spacer.paragraph_format.space_after = Pt(0)

    sig_table = doc.add_table(rows=1, cols=2)
    _set_table_borders_none(sig_table)
    _configure_fixed_table_widths(sig_table, [4200, 5155])
    _set_row_cant_split(sig_table.rows[0])

    rc_left = sig_table.rows[0].cells[0]
    rc_right = sig_table.rows[0].cells[1]
    _set_cell_margins(rc_left, top_dxa=40, bottom_dxa=40, left_dxa=40, right_dxa=60)
    _set_cell_margins(rc_right, top_dxa=40, bottom_dxa=40, left_dxa=60, right_dxa=40)

    p_nn_hdr = rc_left.paragraphs[0]
    p_nn_hdr.alignment = WD_ALIGN_PARAGRAPH.LEFT
    p_nn_hdr.paragraph_format.space_before = Pt(0)
    p_nn_hdr.paragraph_format.space_after = Pt(2)
    _set_run_font(p_nn_hdr.add_run("Nơi nhận:"), size_pt=12, bold=True, italic=True)

    rec_items = [ln.strip() for ln in recipients_list.splitlines() if ln.strip()]
    if not rec_items:
        rec_items = ["- Như trên;", "- Lưu: VT."]
    for item in rec_items:
        p_item = rc_left.add_paragraph()
        p_item.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p_item.paragraph_format.space_before = Pt(0)
        p_item.paragraph_format.space_after = Pt(1)
        p_item.paragraph_format.line_spacing = 1.1
        _set_run_font(p_item.add_run(item), size_pt=11, bold=False, italic=False)

    # Cột phải: Chức vụ người ký (hỗ trợ nhiều dòng), 4 dòng trống, Họ tên người ký
    title_lines = [ln.strip() for ln in signer_title.splitlines() if ln.strip()] or ["NGƯỜI LẬP BÁO CÁO"]
    for idx, tline in enumerate(title_lines):
        p_st = rc_right.paragraphs[0] if idx == 0 else rc_right.add_paragraph()
        p_st.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_st.paragraph_format.space_before = Pt(0)
        p_st.paragraph_format.space_after = Pt(1)
        _set_run_font(p_st.add_run(tline.upper()), size_pt=13, bold=True)

    for _ in range(4):
        p_blank = rc_right.add_paragraph()
        p_blank.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_blank.paragraph_format.space_before = Pt(0)
        p_blank.paragraph_format.space_after = Pt(0)
        _set_run_font(p_blank.add_run(""), size_pt=13)

    if signer_name:
        p_sname = rc_right.add_paragraph()
        p_sname.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_sname.paragraph_format.space_before = Pt(2)
        p_sname.paragraph_format.space_after = Pt(0)
        _set_run_font(p_sname.add_run(signer_name), size_pt=13, bold=True)

    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()
