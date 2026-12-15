from __future__ import annotations

import base64
import binascii
import re
from typing import Any

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from flood.models import FinalizedReport, FinalizedReportDocument, ReportDocumentProfile
from users.models import User
from .report_map_service import render_report_maps_bundle
from .report_service import REPORT_TYPE_LABELS, get_finalized_report_for_user
from .report_word_service import _format_dt_vn, _format_num, build_report_docx

DOCX_CONTENT_TYPE = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)

DOCUMENT_EDITABLE_FIELDS = (
    "parent_agency",
    "issuing_agency",
    "doc_number",
    "location_name",
    "issued_date",
    "doc_title",
    "subject",
    "recipient_to",
    "opening_text",
    "summary_comment",
    "recommendations",
    "recipients_list",
    "signer_title",
    "signer_name",
    "include_map",
    "map_options",
    "landscape_table",
    "include_chart",
)

DEFAULT_MAP_OPTIONS: dict[str, Any] = {
    "show_water": True,
    "show_roads": True,
    "show_labels": True,
    "show_zone_labels": False,
    "map_title": "",
}


def normalize_map_options(raw_options: Any) -> dict[str, Any]:
    """Chuẩn hóa tùy chọn dựng ảnh bản đồ kèm giá trị mặc định an toàn."""
    opts = raw_options if isinstance(raw_options, dict) else {}
    return {
        "show_water": bool(opts.get("show_water", True)),
        "show_roads": bool(opts.get("show_roads", True)),
        "show_labels": bool(opts.get("show_labels", True)),
        "show_zone_labels": bool(opts.get("show_zone_labels", False)),
        "map_title": str(opts.get("map_title") or "").strip(),
    }


def _sanitize_doc_filename_part(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", (value or "").strip())
    return cleaned.strip("._-") or "report"


def decode_chart_image_base64(raw_value: str | None) -> bytes | None:
    """Giải mã an toàn chuỗi base64 ảnh biểu đồ (hỗ trợ cả có/không có prefix data URL)."""
    if raw_value is None:
        return None
    text = str(raw_value).strip()
    if not text:
        return None

    if text.startswith("data:"):
        if ";base64," not in text:
            raise ValidationError(
                {"chart_image_base64": "Chuỗi ảnh biểu đồ base64 không đúng định dạng."}
            )
        text = text.split(";base64,", 1)[1].strip()

    try:
        decoded = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValidationError(
            {"chart_image_base64": "Không thể giải mã dữ liệu ảnh biểu đồ base64."}
        ) from exc

    if not decoded or not (
        decoded.startswith(b"\x89PNG\r\n\x1a\n") or decoded.startswith(b"\xff\xd8\xff")
    ):
        raise ValidationError(
            {"chart_image_base64": "Ảnh biểu đồ phải là định dạng PNG hoặc JPEG hợp lệ."}
        )
    return decoded


def generate_suggested_document_fields(
    report: FinalizedReport,
    profile: ReportDocumentProfile | None = None,
) -> dict[str, Any]:
    """Tự động gợi ý trích yếu, lời mở đầu, đánh giá và kiến nghị từ snapshot của FinalizedReport."""
    snapshot = report.result_snapshot if isinstance(report.result_snapshot, dict) else {}
    params_display = snapshot.get("parameters_display") or {}
    summary = snapshot.get("summary") or {}
    rows = snapshot.get("rows") or []

    rtype_label = params_display.get("report_type_label") or REPORT_TYPE_LABELS.get(
        report.report_type, report.report_type
    )
    scope_summary = params_display.get("scope_summary") or "khu vực quản lý"
    event_label = params_display.get("flood_event_label")
    date_from = params_display.get("date_from")
    date_to = params_display.get("date_to")

    if event_label:
        period_clause = f"đợt ngập {event_label}"
    elif date_from or date_to:
        period_clause = f"giai đoạn từ {_format_dt_vn(date_from)} đến {_format_dt_vn(date_to)}"
    else:
        period_clause = "kỳ báo cáo"

    subject = f"Về kết quả {rtype_label.lower()} ({period_clause}) trên địa bàn {scope_summary}"
    if len(subject) > 500:
        subject = subject[:497] + "..."

    opening_text = (
        f"Thực hiện công tác tổng hợp, đánh giá tình hình thiên tai và ngập lụt phục vụ chỉ đạo điều hành, "
        f"đơn vị tổng hợp kết quả {rtype_label.lower()} đối với {period_clause} "
        f"trong phạm vi {scope_summary} từ hồ sơ chốt số liệu {report.code} (phiên bản v{report.version_number})."
    )

    if report.report_type == FinalizedReport.ReportType.BY_ADMIN_UNIT:
        top_row = rows[0] if rows else None
        top_clause = (
            f" Đơn vị chịu ảnh hưởng lớn nhất là {top_row.get('unit_name')} "
            f"với diện tích ngập {_format_num(top_row.get('flooded_area_ha'), 2)} ha "
            f"({_format_num(top_row.get('flooded_ratio_pct'), 2)}% diện tích đơn vị)."
            if top_row
            else ""
        )
        summary_comment = (
            f"Trong kỳ thống kê, toàn phạm vi ghi nhận {summary.get('total_zones', 0)} vùng ngập "
            f"trên địa bàn {summary.get('total_admin_units', 0)} đơn vị hành chính; "
            f"tổng diện tích ngập sau khi gộp phần chồng lấn đạt "
            f"{_format_num(summary.get('total_flooded_area_ha'), 2)} ha "
            f"(chiếm {_format_num(summary.get('flooded_ratio_pct'), 2)}% diện tích phạm vi), "
            f"độ sâu ngập lớn nhất {_format_num(summary.get('max_depth_cm'), 0)} cm.{top_clause}"
        )
    elif report.report_type == FinalizedReport.ReportType.BY_FLOOD_EVENT:
        top_row = rows[0] if rows else None
        top_clause = (
            f" Trong đó, {top_row.get('event_name')} gây ngập diện rộng nhất với "
            f"{_format_num(top_row.get('total_area_ha'), 2)} ha."
            if top_row
            else ""
        )
        summary_comment = (
            f"Kết quả tổng hợp theo {summary.get('total_events', 0)} đợt/nhóm ngập cho thấy "
            f"tổng diện tích ngập đã gộp đạt {_format_num(summary.get('total_area_ha'), 2)} ha, "
            f"ảnh hưởng {summary.get('affected_communes_count', 0)} xã/phường, "
            f"{summary.get('affected_roads_count', 0)} đoạn đường "
            f"({_format_num(summary.get('flooded_roads_km'), 2)} km) và "
            f"{summary.get('affected_buildings_count', 0)} công trình.{top_clause}"
        )
    elif report.report_type == FinalizedReport.ReportType.REPEATED_FLOOD:
        min_ev = summary.get("min_events", params_display.get("repeated_min_events") or 2)
        summary_comment = (
            f"Phân tích chồng lớp không gian từ {min_ev} đợt ngập trở lên xác định "
            f"tổng diện tích ngập lặp lại là {_format_num(summary.get('total_repeated_area_ha'), 2)} ha "
            f"tại {summary.get('affected_admin_units_count', 0)} đơn vị hành chính, "
            f"với mức chồng lặp cao nhất đạt {summary.get('max_overlap_events', 0)} đợt."
        )
    else:
        summary_comment = (
            f"Số liệu diễn biến qua {summary.get('total_months', 0)} tháng ghi nhận "
            f"tổng diện tích ngập hợp nhất toàn kỳ là "
            f"{_format_num(summary.get('total_union_area_ha'), 2)} ha; "
            f"đỉnh điểm ngập rơi vào {summary.get('peak_month') or '—'} với diện tích "
            f"{_format_num(summary.get('peak_area_ha'), 2)} ha."
        )

    peak_overview = snapshot.get("peak_overview")
    if isinstance(peak_overview, dict) and peak_overview.get("total_zones"):
        peak_ha = _format_num(peak_overview.get("peak_total_area_ha"), 2)
        curr_ha = _format_num(peak_overview.get("current_total_area_ha"), 2)
        summary_comment += (
            f" Đối chiếu diễn biến Đỉnh lũ và Hiện tại cho thấy tổng diện tích ngập đã gộp "
            f"biến động từ {peak_ha} ha (thời điểm đỉnh lũ) xuống/thành {curr_ha} ha (hiện tại), "
            f"với {peak_overview.get('zones_changed_from_peak_count', 0)}/{peak_overview.get('total_zones', 0)} "
            f"vùng có thay đổi ranh giới hoặc độ sâu."
        )

    recommendations = (
        "1. Tổ chức kiểm tra thực địa, khơi thông hệ thống thoát nước tại các khu vực ngập sâu và khu vực ngập lặp lại.\n"
        "2. Bố trí biển cảnh báo, lực lượng trực chốt và phương án phân luồng giao thông tại các tuyến đường bị ngập.\n"
        "3. Tiếp tục cập nhật diễn biến vùng ngập theo thời gian thực trên hệ thống GIS phục vụ công tác chỉ đạo, ứng phó."
    )

    default_recipients = (
        profile.default_recipients.strip()
        if profile is not None and profile.default_recipients.strip()
        else "- Như trên;\n- Ban Chỉ huy PCTT & TKCN;\n- Lưu: VT."
    )

    return {
        "doc_number": f"{report.version_number:02d}/BC-{report.code}"[:80],
        "issued_date": timezone.localdate().isoformat(),
        "subject": subject,
        "opening_text": opening_text,
        "summary_comment": summary_comment,
        "recommendations": recommendations,
        "recipients_list": default_recipients,
    }


def get_report_document_editor_context(
    *,
    user: User,
    report: FinalizedReport,
) -> dict[str, Any]:
    """Tải hồ sơ người dùng, bản nháp hiện tại, bản nháp gần nhất khác và gợi ý nội dung."""
    get_finalized_report_for_user(user=user, report=report)
    profile = ReportDocumentProfile.objects.filter(user=user).first()
    draft = FinalizedReportDocument.objects.filter(
        finalized_report=report, author=user
    ).first()
    previous_draft = (
        FinalizedReportDocument.objects.select_related("finalized_report")
        .filter(author=user)
        .exclude(finalized_report_id=report.id)
        .order_by("-updated_at", "-id")
        .first()
    )
    suggested_fields = generate_suggested_document_fields(report, profile=profile)
    return {
        "report": report,
        "profile": profile,
        "draft": draft,
        "previous_draft": previous_draft,
        "suggested_fields": suggested_fields,
    }


def save_report_document_draft(
    *,
    user: User,
    report: FinalizedReport,
    validated_data: dict[str, Any],
    save_profile: bool = True,
) -> dict[str, Any]:
    """Lưu bản nháp văn bản báo cáo theo (finalized_report, author) và cập nhật hồ sơ cố định nếu bật."""
    get_finalized_report_for_user(user=user, report=report)

    doc_defaults: dict[str, Any] = {}
    for field in DOCUMENT_EDITABLE_FIELDS:
        if field in validated_data:
            doc_defaults[field] = validated_data[field]
    if "map_options" in doc_defaults:
        doc_defaults["map_options"] = normalize_map_options(doc_defaults["map_options"])
    if not (doc_defaults.get("doc_title") or "").strip():
        doc_defaults["doc_title"] = "BÁO CÁO"

    with transaction.atomic():
        draft, _ = FinalizedReportDocument.objects.update_or_create(
            finalized_report=report,
            author=user,
            defaults=doc_defaults,
        )
        profile: ReportDocumentProfile | None = ReportDocumentProfile.objects.filter(
            user=user
        ).first()
        if save_profile:
            profile_defaults = {
                "parent_agency": draft.parent_agency,
                "issuing_agency": draft.issuing_agency,
                "location_name": draft.location_name,
                "signer_title": draft.signer_title,
                "signer_name": draft.signer_name,
                "default_recipients": draft.recipients_list,
            }
            profile, _ = ReportDocumentProfile.objects.update_or_create(
                user=user,
                defaults=profile_defaults,
            )

    return {"draft": draft, "profile": profile}


def export_finalized_report_word(
    *,
    user: User,
    report: FinalizedReport,
    validated_data: dict[str, Any],
    save_draft: bool = True,
    save_profile: bool = True,
    chart_image_base64: str | None = None,
) -> tuple[bytes, str, str]:
    """Dựng bản đồ (nếu chọn), lưu nháp (nếu bật) và xuất tệp Word (.docx) chuẩn NĐ 30/2020."""
    get_finalized_report_for_user(user=user, report=report)

    chart_png_bytes = decode_chart_image_base64(chart_image_base64)

    existing_draft = FinalizedReportDocument.objects.filter(
        finalized_report=report, author=user
    ).first()
    merged_data: dict[str, Any] = {}
    for field in DOCUMENT_EDITABLE_FIELDS:
        if field in validated_data:
            merged_data[field] = validated_data[field]
        elif existing_draft is not None:
            merged_data[field] = getattr(existing_draft, field)

    merged_data["map_options"] = normalize_map_options(merged_data.get("map_options"))
    if not (merged_data.get("doc_title") or "").strip():
        merged_data["doc_title"] = "BÁO CÁO"

    if save_draft:
        save_report_document_draft(
            user=user,
            report=report,
            validated_data=merged_data,
            save_profile=save_profile,
        )

    map_png_bytes: bytes | None = None
    map_scale_text: str | None = None
    peak_map_png_bytes: bytes | None = None
    peak_map_scale_text: str | None = None
    if bool(merged_data.get("include_map", True)):
        map_opts = merged_data["map_options"]
        rendered_bundle = render_report_maps_bundle(
            report,
            show_water=map_opts["show_water"],
            show_roads=map_opts["show_roads"],
            show_labels=map_opts["show_labels"],
            show_zone_labels=map_opts["show_zone_labels"],
            map_title=map_opts["map_title"] or None,
        )
        current_map = rendered_bundle["current"]
        peak_map = rendered_bundle["peak"]
        map_png_bytes = current_map["png_bytes"]
        map_scale_text = current_map["scale_text"]
        peak_map_png_bytes = peak_map["png_bytes"]
        peak_map_scale_text = peak_map["scale_text"]

    docx_bytes = build_report_docx(
        report=report,
        document_data=merged_data,
        map_png_bytes=map_png_bytes,
        map_scale_text=map_scale_text,
        peak_map_png_bytes=peak_map_png_bytes,
        peak_map_scale_text=peak_map_scale_text,
        chart_png_bytes=chart_png_bytes,
    )
    safe_code = _sanitize_doc_filename_part(report.code)
    filename = f"bao_cao_{safe_code}_v{report.version_number}.docx"
    return docx_bytes, DOCX_CONTENT_TYPE, filename
