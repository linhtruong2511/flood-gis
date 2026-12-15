from decimal import Decimal
from django.contrib.gis.db import models
from django.contrib.gis.db.models.functions import IsValid, Transform
from django.contrib.postgres.indexes import GistIndex
from django.core.validators import MinValueValidator, MaxValueValidator, RegexValidator
from django.db.models import Q, F, Case, When, Value
from django.db.models.functions import Now
from users.models import User

class FloodEvent(models.Model):
    class EventType(models.TextChoices):
        RAIN = 'RAIN', 'Rain'
        STORM = 'STORM', 'Storm'
        HIGH_TIDE = 'HIGH_TIDE', 'High Tide'
        FLOOD = 'FLOOD', 'Flood'

    class Status(models.TextChoices):
        VISIBLE = 'VISIBLE', 'Visible'
        HIDDEN = 'HIDDEN', 'Hidden'

    id = models.BigAutoField(primary_key=True)
    code = models.CharField(max_length=30, unique=True)
    name = models.CharField(max_length=200)
    event_type = models.CharField(max_length=20, choices=EventType.choices)
    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    description = models.TextField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.VISIBLE)
    created_by = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        db_column='created_by',
        related_name='created_flood_events',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'flood_events'
        constraints = [
            models.CheckConstraint(
                condition=Q(event_type__in=['RAIN', 'STORM', 'HIGH_TIDE', 'FLOOD']),
                name='chk_flood_event_type',
            ),
            models.CheckConstraint(
                condition=Q(status__in=['VISIBLE', 'HIDDEN']),
                name='chk_flood_event_status',
            ),
            models.CheckConstraint(
                condition=Q(ended_at__isnull=True) | Q(ended_at__gt=F('started_at')),
                name='chk_flood_event_dates',
            ),
        ]

    def __str__(self):
        return f"{self.code} - {self.name}"


class FloodZone(models.Model):
    class BoundaryType(models.TextChoices):
        SURVEYED = 'SURVEYED', 'Surveyed'
        ESTIMATED = 'ESTIMATED', 'Estimated'

    class SeverityLevel(models.TextChoices):
        LIGHT = 'LIGHT', 'Light'
        MODERATE = 'MODERATE', 'Moderate'
        SEVERE = 'SEVERE', 'Severe'
        EXTREME = 'EXTREME', 'Extreme'

    class DataSource(models.TextChoices):
        SURVEY = 'SURVEY', 'Survey'
        CITIZEN_REPORT = 'CITIZEN_REPORT', 'Citizen Report'
        PHOTO = 'PHOTO', 'Photo'
        SENSOR = 'SENSOR', 'Sensor'

    id = models.BigAutoField(primary_key=True)
    code = models.CharField(max_length=30, unique=True)
    flood_event = models.ForeignKey(
        FloodEvent,
        on_delete=models.RESTRICT,
        null=True,
        blank=True,
        db_column='flood_event_id',
        related_name='flood_zones',
    )
    boundary_type = models.CharField(max_length=20, choices=BoundaryType.choices)
    center_point = models.PointField(srid=4326, null=True, blank=True)
    estimated_radius_m = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.01'))],
    )
    geom = models.MultiPolygonField(srid=4326)

    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)  # NULL nghĩa là đang ngập (BR-01)
    max_depth_cm = models.IntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(300)]
    )
    avg_depth_cm = models.IntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1)],
    )

    # Cột GENERATED ALWAYS AS ... STORED (BR-03)
    severity_level = models.GeneratedField(
        expression=Case(
            When(max_depth_cm__lt=15, then=Value('LIGHT')),
            When(max_depth_cm__lt=30, then=Value('MODERATE')),
            When(max_depth_cm__lt=50, then=Value('SEVERE')),
            default=Value('EXTREME'),
            output_field=models.CharField(max_length=20),
        ),
        output_field=models.CharField(max_length=20, choices=SeverityLevel.choices),
        db_persist=True,
    )

    area_ha = models.DecimalField(
        max_digits=12,
        decimal_places=4,
        validators=[MinValueValidator(Decimal('0.0100'))],
    )
    data_source = models.CharField(
        max_length=30,
        choices=DataSource.choices,
        null=True,
        blank=True,
    )
    note = models.TextField(null=True, blank=True)
    photos = models.JSONField(default=list)
    created_by = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        db_column='created_by',
        related_name='created_flood_zones',
    )
    is_cancelled = models.BooleanField(default=False)  # Hủy mềm theo BR-08
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'flood_zones'
        indexes = [
            GistIndex(fields=['geom'], name='idx_flood_zones_geom'),
            GistIndex(Transform('geom', 3405), name='idx_flood_zones_geom_3405'),
            models.Index(
                fields=['started_at', 'ended_at'],
                name='idx_flood_zones_active_time',
                condition=Q(is_cancelled=False),
            ),
            models.Index(
                fields=['flood_event'],
                name='idx_flood_zones_event',
                condition=Q(is_cancelled=False),
            ),
            models.Index(
                fields=['severity_level'],
                name='idx_flood_zones_severity',
                condition=Q(is_cancelled=False),
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(boundary_type__in=['SURVEYED', 'ESTIMATED']),
                name='chk_fz_boundary_type',
            ),
            models.CheckConstraint(
                condition=Q(estimated_radius_m__isnull=True) | Q(estimated_radius_m__gt=0),
                name='chk_fz_estimated_radius',
            ),
            models.CheckConstraint(
                condition=Q(max_depth_cm__gt=0) & Q(max_depth_cm__lte=300),
                name='chk_fz_max_depth',
            ),
            models.CheckConstraint(
                condition=Q(avg_depth_cm__isnull=True)
                | (Q(avg_depth_cm__gt=0) & Q(avg_depth_cm__lte=F('max_depth_cm'))),
                name='chk_fz_avg_depth',
            ),
            models.CheckConstraint(
                condition=Q(area_ha__gte=Decimal('0.01')),
                name='chk_fz_area_ha',
            ),
            models.CheckConstraint(
                condition=Q(data_source__isnull=True)
                | Q(data_source__in=['SURVEY', 'CITIZEN_REPORT', 'PHOTO', 'SENSOR']),
                name='chk_fz_data_source',
            ),
            models.CheckConstraint(
                condition=Q(geom__isvalid=True),
                name='chk_fz_geom_valid',
            ),
            models.CheckConstraint(
                condition=Q(ended_at__isnull=True) | Q(ended_at__gt=F('started_at')),
                name='chk_fz_dates',
            ),
            models.CheckConstraint(
                condition=Q(boundary_type='SURVEYED')
                | (
                    Q(boundary_type='ESTIMATED')
                    & Q(center_point__isnull=False)
                    & Q(estimated_radius_m__isnull=False)
                ),
                name='chk_fz_boundary_requirement',
            ),
        ]

    def __str__(self):
        return f"{self.code} ({self.severity_level})"


class FloodZoneVersion(models.Model):
    """Lưu lịch sử các phiên bản ranh giới & hiện trạng vùng ngập theo thời gian."""

    id = models.BigAutoField(primary_key=True)
    flood_zone = models.ForeignKey(
        FloodZone,
        on_delete=models.CASCADE,
        related_name='versions',
    )
    version_number = models.IntegerField(validators=[MinValueValidator(1)])
    is_baseline = models.BooleanField(default=False)

    boundary_type = models.CharField(max_length=20, choices=FloodZone.BoundaryType.choices)
    center_point = models.PointField(srid=4326, null=True, blank=True)
    estimated_radius_m = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
        validators=[MinValueValidator(Decimal('0.01'))],
    )
    geom = models.MultiPolygonField(srid=4326)

    started_at = models.DateTimeField()
    ended_at = models.DateTimeField(null=True, blank=True)
    max_depth_cm = models.IntegerField(
        validators=[MinValueValidator(1), MaxValueValidator(300)]
    )
    avg_depth_cm = models.IntegerField(
        null=True,
        blank=True,
        validators=[MinValueValidator(1)],
    )
    severity_level = models.CharField(max_length=20, choices=FloodZone.SeverityLevel.choices)
    area_ha = models.DecimalField(
        max_digits=12,
        decimal_places=4,
        validators=[MinValueValidator(Decimal('0.0100'))],
    )
    data_source = models.CharField(
        max_length=30,
        choices=FloodZone.DataSource.choices,
        null=True,
        blank=True,
    )
    note = models.TextField(null=True, blank=True)
    photos = models.JSONField(default=list)

    recorded_at = models.DateTimeField()
    change_note = models.CharField(max_length=500, blank=True, default='')
    created_by = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        db_column='created_by',
        related_name='created_flood_zone_versions',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'flood_zone_versions'
        indexes = [
            models.Index(
                fields=['flood_zone', 'version_number'],
                name='idx_fz_versions_zone_ver',
            ),
            models.Index(
                fields=['flood_zone', 'recorded_at'],
                name='idx_fz_versions_zone_time',
            ),
            GistIndex(fields=['geom'], name='idx_fz_versions_geom'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['flood_zone', 'version_number'],
                name='uq_flood_zone_version_num',
            ),
            models.CheckConstraint(
                condition=Q(version_number__gte=1),
                name='chk_fzv_version_gte_1',
            ),
            models.CheckConstraint(
                condition=Q(boundary_type__in=['SURVEYED', 'ESTIMATED']),
                name='chk_fzv_boundary_type',
            ),
            models.CheckConstraint(
                condition=Q(max_depth_cm__gt=0) & Q(max_depth_cm__lte=300),
                name='chk_fzv_max_depth',
            ),
            models.CheckConstraint(
                condition=Q(area_ha__gte=Decimal('0.01')),
                name='chk_fzv_area_ha',
            ),
            models.CheckConstraint(
                condition=Q(geom__isvalid=True),
                name='chk_fzv_geom_valid',
            ),
        ]

    def __str__(self):
        return f"FloodZone#{self.flood_zone_id} v{self.version_number}"


class AuditLog(models.Model):
    class EntityType(models.TextChoices):
        FLOOD_EVENT = 'FLOOD_EVENT', 'Flood Event'
        FLOOD_ZONE = 'FLOOD_ZONE', 'Flood Zone'
        USER = 'USER', 'User'
        BASE_LAYER = 'BASE_LAYER', 'Base Layer'
        FINALIZED_REPORT = 'FINALIZED_REPORT', 'Finalized Report'

    class Action(models.TextChoices):
        CREATE = 'CREATE', 'Create'
        UPDATE = 'UPDATE', 'Update'
        CANCEL = 'CANCEL', 'Cancel'
        RESTORE = 'RESTORE', 'Restore'
        HIDE = 'HIDE', 'Hide'
        UNHIDE = 'UNHIDE', 'Unhide'
        DELETE = 'DELETE', 'Delete'
        LOCK = 'LOCK', 'Lock'
        UNLOCK = 'UNLOCK', 'Unlock'
        FINALIZE = 'FINALIZE', 'Finalize'

    id = models.BigAutoField(primary_key=True)
    entity_type = models.CharField(max_length=30, choices=EntityType.choices)
    entity_id = models.BigIntegerField()
    action = models.CharField(max_length=20, choices=Action.choices)
    old_values = models.JSONField(null=True, blank=True)
    new_values = models.JSONField(null=True, blank=True)
    performed_by = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        db_column='performed_by',
        related_name='audit_logs',
    )
    performed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'audit_logs'
        indexes = [
            models.Index(
                fields=['entity_type', 'entity_id', '-performed_at'],
                name='idx_audit_logs_entity',
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    entity_type__in=[
                        'FLOOD_EVENT',
                        'FLOOD_ZONE',
                        'USER',
                        'BASE_LAYER',
                        'FINALIZED_REPORT',
                    ]
                ),
                name='chk_audit_entity_type',
            ),
            models.CheckConstraint(
                condition=Q(
                    action__in=[
                        'CREATE',
                        'UPDATE',
                        'CANCEL',
                        'RESTORE',
                        'HIDE',
                        'UNHIDE',
                        'DELETE',
                        'LOCK',
                        'UNLOCK',
                        'FINALIZE',
                    ]
                ),
                name='chk_audit_action',
            ),
        ]

    def __str__(self):
        return f"{self.entity_type}#{self.entity_id} {self.action} by {self.performed_by_id}"


class FloodNotification(models.Model):
    """Thông báo khi vùng ngập lấn sang đơn vị hành chính khác (BR-10, UC025)."""

    class EventKind(models.TextChoices):
        CREATE = "CREATE", "Create"
        UPDATE = "UPDATE", "Update"

    id = models.BigAutoField(primary_key=True)
    flood_zone = models.ForeignKey(
        FloodZone,
        on_delete=models.CASCADE,
        related_name="notifications",
    )
    encroached_commune_gid = models.BigIntegerField()
    encroached_commune_code = models.CharField(max_length=30, null=True, blank=True)
    encroached_commune_name = models.CharField(max_length=254, null=True, blank=True)
    encroached_province_name = models.CharField(max_length=254, null=True, blank=True)
    recipient = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="flood_notifications",
    )
    reporter = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        related_name="reported_flood_notifications",
    )
    event_kind = models.CharField(
        max_length=20,
        choices=EventKind.choices,
        default=EventKind.CREATE,
    )
    created_at = models.DateTimeField(auto_now_add=True)
    is_read = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "notifications"
        indexes = [
            models.Index(
                fields=["recipient", "is_read", "-created_at"],
                name="idx_notifications_unread",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(event_kind__in=["CREATE", "UPDATE"]),
                name="chk_notification_event_kind",
            ),
        ]

    def __str__(self):
        return (
            f"Notification#{self.id} zone={self.flood_zone_id} "
            f"unit={self.encroached_commune_gid} -> user={self.recipient_id}"
        )


class FinalizedReport(models.Model):
    """Báo cáo thống kê thiệt hại đã chốt theo phiên bản, bất biến (FR-07, BR-11)."""

    class ReportType(models.TextChoices):
        BY_ADMIN_UNIT = "BY_ADMIN_UNIT", "By Admin Unit"
        BY_FLOOD_EVENT = "BY_FLOOD_EVENT", "By Flood Event"
        REPEATED_FLOOD = "REPEATED_FLOOD", "Repeated Flood"
        MONTHLY_TREND = "MONTHLY_TREND", "Monthly Trend"

    id = models.BigAutoField(primary_key=True)
    code = models.CharField(max_length=40, unique=True)
    report_type = models.CharField(max_length=30, choices=ReportType.choices)
    parameters = models.JSONField()
    parameters_hash = models.CharField(max_length=64)
    version_number = models.IntegerField(validators=[MinValueValidator(1)])
    result_snapshot = models.JSONField()
    finalized_by = models.ForeignKey(
        User,
        on_delete=models.RESTRICT,
        db_column="finalized_by",
        related_name="finalized_reports",
    )
    finalized_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "finalized_reports"
        indexes = [
            models.Index(
                fields=["report_type", "parameters_hash", "-version_number"],
                name="idx_finalized_report_lookup",
            ),
            models.Index(
                fields=["-finalized_at"],
                name="idx_finalized_report_at",
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(
                    report_type__in=[
                        "BY_ADMIN_UNIT",
                        "BY_FLOOD_EVENT",
                        "REPEATED_FLOOD",
                        "MONTHLY_TREND",
                    ]
                ),
                name="chk_report_type",
            ),
            models.CheckConstraint(
                condition=Q(version_number__gte=1),
                name="chk_report_version_gte_1",
            ),
            models.UniqueConstraint(
                fields=["report_type", "parameters_hash", "version_number"],
                name="uq_finalized_report_version",
            ),
        ]

    def __str__(self):
        return f"{self.code} ({self.report_type} v{self.version_number})"


class ReportDocumentProfile(models.Model):
    """Hồ sơ thông tin hành chính cố định của người dùng khi soạn thảo văn bản báo cáo."""

    id = models.BigAutoField(primary_key=True)
    user = models.OneToOneField(
        User,
        on_delete=models.CASCADE,
        related_name="report_document_profile",
    )
    parent_agency = models.CharField(max_length=255, blank=True, default="")
    issuing_agency = models.CharField(max_length=255, blank=True, default="")
    location_name = models.CharField(max_length=120, blank=True, default="")
    signer_title = models.CharField(max_length=200, blank=True, default="")
    signer_name = models.CharField(max_length=150, blank=True, default="")
    default_recipients = models.TextField(blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "report_document_profiles"

    def __str__(self):
        return f"ReportDocumentProfile(user={self.user_id})"


class FinalizedReportDocument(models.Model):
    """Bản soạn thảo văn bản hành chính gắn với từng (finalized_report, author)."""

    id = models.BigAutoField(primary_key=True)
    finalized_report = models.ForeignKey(
        FinalizedReport,
        on_delete=models.CASCADE,
        related_name="word_documents",
    )
    author = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="report_word_documents",
    )
    parent_agency = models.CharField(max_length=255, blank=True, default="")
    issuing_agency = models.CharField(max_length=255, blank=True, default="")
    doc_number = models.CharField(max_length=80, blank=True, default="")
    location_name = models.CharField(max_length=120, blank=True, default="")
    issued_date = models.DateField(null=True, blank=True)
    doc_title = models.CharField(max_length=120, blank=True, default="BÁO CÁO")
    subject = models.CharField(max_length=500, blank=True, default="")
    recipient_to = models.TextField(blank=True, default="")
    opening_text = models.TextField(blank=True, default="")
    summary_comment = models.TextField(blank=True, default="")
    recommendations = models.TextField(blank=True, default="")
    recipients_list = models.TextField(blank=True, default="")
    signer_title = models.CharField(max_length=200, blank=True, default="")
    signer_name = models.CharField(max_length=150, blank=True, default="")
    include_map = models.BooleanField(default=True)
    map_options = models.JSONField(default=dict, blank=True)
    landscape_table = models.BooleanField(default=False)
    include_chart = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "finalized_report_documents"
        indexes = [
            models.Index(
                fields=["author", "-updated_at"],
                name="idx_report_doc_author_updated",
            ),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["finalized_report", "author"],
                name="uq_finalized_report_doc_author",
            ),
        ]

    def __str__(self):
        return f"ReportDoc#{self.id} report={self.finalized_report_id} author={self.author_id}"
