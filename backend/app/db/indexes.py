from loguru import logger
from motor.motor_asyncio import AsyncIOMotorDatabase
from pymongo import ASCENDING, DESCENDING, TEXT
from pymongo.errors import OperationFailure


async def _create_text_index(collection, keys, *, name: str) -> None:
    """Text indexes are optional: nothing in the app issues $text queries.

    Amazon DocumentDB rejects a text index combined with other keys, so a failure here
    must never stop startup (the same call still creates the index on MongoDB).
    """
    try:
        await collection.create_index(keys, name=name)
    except OperationFailure as exc:
        logger.warning(f"Skipped optional text index {name}: {exc.details or exc}")


async def create_indexes(db: AsyncIOMotorDatabase) -> None:
    """
    Creates all MongoDB indexes for every collection.
    Safe to run on every startup — Motor skips indexes that already exist.
    Indexes are ordered from most critical (unique constraints) to supplementary.
    """
    logger.info("Creating MongoDB indexes...")

    # ── organizations ─────────────────────────────────────────────────────────
    await db.organizations.create_index(
        [("name", ASCENDING)], unique=True, name="org_name_unique"
    )
    await db.organizations.create_index(
        [("slug", ASCENDING)], unique=True, name="org_slug_unique"
    )
    await db.organizations.create_index(
        [("status", ASCENDING)], name="org_status"
    )

    # ── users ─────────────────────────────────────────────────────────────────
    await db.users.create_index(
        [("email", ASCENDING)], unique=True, name="user_email_unique"
    )
    await db.users.create_index(
        [("org_id", ASCENDING), ("role", ASCENDING)], name="user_org_role"
    )
    await db.users.create_index(
        [("org_id", ASCENDING), ("is_active", ASCENDING)], name="user_org_active"
    )
    # Text index for admin user search
    await _create_text_index(
        db.users, [("name", TEXT), ("email", TEXT)], name="user_text_search"
    )

    # ── user_projects ─────────────────────────────────────────────────────────
    # Unique partial index: one active assignment per user per project
    await db.user_projects.create_index(
        [("org_id", ASCENDING), ("user_id", ASCENDING), ("project_id", ASCENDING)],
        unique=True,
        partialFilterExpression={"is_active": True},
        name="user_project_active_unique",
    )
    await db.user_projects.create_index(
        [("org_id", ASCENDING), ("project_id", ASCENDING), ("is_active", ASCENDING)],
        name="user_project_by_project",
    )
    await db.user_projects.create_index(
        [("org_id", ASCENDING), ("user_id", ASCENDING), ("is_active", ASCENDING)],
        name="user_project_by_user",
    )

    # ── projects ──────────────────────────────────────────────────────────────
    await db.projects.create_index(
        [("org_id", ASCENDING), ("status", ASCENDING)], name="project_org_status"
    )
    await db.projects.create_index(
        [("org_id", ASCENDING), ("created_at", DESCENDING)], name="project_org_date"
    )
    await _create_text_index(
        db.projects,
        [("org_id", ASCENDING), ("name", TEXT), ("description", TEXT)],
        name="project_text_search",
    )

    # ── towers ────────────────────────────────────────────────────────────────
    await db.towers.create_index(
        [("project_id", ASCENDING), ("org_id", ASCENDING)], name="tower_project"
    )

    # ── floors ────────────────────────────────────────────────────────────────
    await db.floors.create_index(
        [("tower_id", ASCENDING), ("org_id", ASCENDING)], name="floor_tower"
    )
    await db.floors.create_index(
        [("tower_id", ASCENDING), ("floor_number", ASCENDING)],
        unique=True,
        name="floor_number_per_tower_unique",
    )

    # ── floorplans ────────────────────────────────────────────────────────────
    await db.floorplans.create_index(
        [("floor_id", ASCENDING), ("is_active", ASCENDING)], name="floorplan_floor"
    )

    # ── capture_pins ──────────────────────────────────────────────────────────
    await db.capture_pins.create_index(
        [("orgId", ASCENDING), ("floorPlanId", ASCENDING), ("sequenceNumber", ASCENDING)],
        name="pin_floorplan_sequence",
    )
    await db.capture_pins.create_index(
        [("orgId", ASCENDING), ("floorId", ASCENDING), ("isPredefined", ASCENDING)],
        name="pin_floor_predefined",
    )

    # ── review_notes ──────────────────────────────────────────────────────────
    await db.review_notes.create_index(
        [("orgId", ASCENDING), ("tourId", ASCENDING), ("captureId", ASCENDING)],
        name="review_note_tour_capture",
    )

    # ── floor_plan_room_maps ──────────────────────────────────────────────────
    # Keyed by floor_plan_id (_id) — one cached AI room map per floor plan,
    # re-extracted only when the plan's image_url changes (see RoomMapService).
    await db.floor_plan_room_maps.create_index(
        [("org_id", ASCENDING)], name="room_map_org"
    )

    # ── rooms ─────────────────────────────────────────────────────────────────
    await db.rooms.create_index(
        [("floor_id", ASCENDING), ("org_id", ASCENDING)], name="room_floor"
    )
    # Drop the legacy unique (floor_id, room_number) index if present. Rooms are now
    # created from capture pins, which reuse human labels ("Pin 4") across re-captures
    # and re-syncs; uniqueness is owned by _id, not the label, so the constraint causes
    # spurious DuplicateKeyError 500s. Best-effort: ignore if it was already removed.
    try:
        existing = await db.rooms.index_information()
        if "room_number_per_floor_unique" in existing:
            await db.rooms.drop_index("room_number_per_floor_unique")
            logger.info("Dropped stale unique index room_number_per_floor_unique.")
    except Exception as exc:
        logger.warning(f"Could not drop room_number_per_floor_unique (continuing): {exc}")
    # Non-unique lookup index on the same key for query performance.
    await db.rooms.create_index(
        [("floor_id", ASCENDING), ("room_number", ASCENDING)],
        name="room_number_per_floor",
    )
    await _create_text_index(
        db.rooms,
        [("org_id", ASCENDING), ("name", TEXT), ("room_number", TEXT)],
        name="room_text_search",
    )

    # ── captures ──────────────────────────────────────────────────────────────
    await db.captures.create_index(
        [("room_id", ASCENDING), ("status", ASCENDING)], name="capture_room_status"
    )
    await db.captures.create_index(
        [("room_id", ASCENDING), ("capture_date", DESCENDING)], name="capture_timeline"
    )
    await db.captures.create_index(
        [("org_id", ASCENDING), ("uploaded_by", ASCENDING), ("created_at", DESCENDING)],
        name="capture_uploader",
    )
    await db.captures.create_index(
        [("org_id", ASCENDING), ("status", ASCENDING), ("created_at", DESCENDING)],
        name="capture_moderation_queue",
    )
    await db.captures.create_index(
        [("org_id", ASCENDING), ("project_id", ASCENDING), ("status", ASCENDING)],
        name="capture_project_status",
    )
    await db.captures.create_index(
        [("tags", ASCENDING), ("org_id", ASCENDING)], name="capture_tags"
    )
    # Every delete of a capture point looks its photos up by room. Without this each lookup read every capture.
    await db.captures.create_index(
        [("orgId", ASCENDING), ("roomId", ASCENDING)], name="capture_by_room", background=True
    )

    # ── notifications ─────────────────────────────────────────────────────────
    await db.notifications.create_index(
        [("recipient_id", ASCENDING), ("is_read", ASCENDING), ("created_at", DESCENDING)],
        name="notification_recipient_unread",
    )
    await db.notifications.create_index(
        [("recipient_id", ASCENDING), ("created_at", DESCENDING)],
        name="notification_recipient_all",
    )
    # TTL index: auto-delete notifications with an expiry set
    await db.notifications.create_index(
        [("expires_at", ASCENDING)],
        expireAfterSeconds=0,
        sparse=True,
        name="notification_ttl",
    )

    # ── activity_logs ─────────────────────────────────────────────────────────
    await db.activity_logs.create_index(
        [("org_id", ASCENDING), ("project_id", ASCENDING), ("created_at", DESCENDING)],
        name="activity_org_project",
    )
    await db.activity_logs.create_index(
        [("org_id", ASCENDING), ("actor_id", ASCENDING), ("created_at", DESCENDING)],
        name="activity_actor",
    )
    # TTL: auto-purge activity logs after 90 days
    await db.activity_logs.create_index(
        [("created_at", ASCENDING)],
        expireAfterSeconds=60 * 60 * 24 * 90,
        name="activity_ttl_90d",
    )

    # ── audit_logs ────────────────────────────────────────────────────────────
    await db.audit_logs.create_index(
        [("org_id", ASCENDING), ("actor_id", ASCENDING), ("created_at", DESCENDING)],
        name="audit_actor",
    )
    await db.audit_logs.create_index(
        [("org_id", ASCENDING), ("resource_type", ASCENDING), ("resource_id", ASCENDING)],
        name="audit_resource",
    )
    # Canonical read path: every API query filters on the string `orgId` and
    # splits project activity from the security/identity category, then sorts by
    # `createdAt`. The two indexes above only cover the legacy snake_case keys,
    # so neither served these queries.
    await db.audit_logs.create_index(
        [("orgId", ASCENDING), ("logCategory", ASCENDING), ("createdAt", DESCENDING)],
        name="audit_org_category_created",
    )
    # TTL: auto-purge audit logs after 365 days
    await db.audit_logs.create_index(
        [("created_at", ASCENDING)],
        expireAfterSeconds=60 * 60 * 24 * 365,
        name="audit_ttl_365d",
    )

    # ── analytics_snapshots ───────────────────────────────────────────────────
    await db.analytics_snapshots.create_index(
        [("org_id", ASCENDING), ("snapshot_type", ASCENDING), ("period_start", DESCENDING)],
        name="analytics_org_type_period",
    )
    await db.analytics_snapshots.create_index(
        [("org_id", ASCENDING), ("project_id", ASCENDING), ("snapshot_type", ASCENDING), ("period_start", DESCENDING)],
        name="analytics_project_type_period",
    )

    # ── ai_jobs ───────────────────────────────────────────────────────────────
    await db.ai_jobs.create_index(
        [("org_id", ASCENDING), ("status", ASCENDING), ("priority", ASCENDING), ("queued_at", ASCENDING)],
        name="ai_job_worker_queue",
    )
    await db.ai_jobs.create_index(
        [("capture_id", ASCENDING), ("job_type", ASCENDING)], name="ai_job_capture"
    )

    # ── progress_analyses (AI timeline comparison cache) ─────────────────────
    # One report per photo pair AND owner: each manager keeps their own; administrators share one.
    try:
        if "progress_analysis_cache" in await db.progress_analyses.index_information():
            await db.progress_analyses.drop_index("progress_analysis_cache")
    except Exception as exc:
        logger.warning(f"Could not drop the old progress_analyses index: {exc}")
    await db.progress_analyses.create_index(
        [
            ("org_id", ASCENDING),
            ("before_timeline_id", ASCENDING),
            ("after_timeline_id", ASCENDING),
            ("owner_id", ASCENDING),
        ],
        name="progress_analysis_cache_owner",
        unique=True,
    )
    await db.progress_analyses.create_index(
        [("org_id", ASCENDING), ("created_at", DESCENDING)],
        name="progress_analysis_org_created",
    )
    await db.progress_analyses.create_index(
        [("org_id", ASCENDING), ("project_id", ASCENDING), ("pin_name", ASCENDING), ("created_at", DESCENDING)],
        name="progress_analysis_org_project_pin",
    )
    await db.progress_analyses.create_index(
        [("org_id", ASCENDING), ("saved", ASCENDING), ("created_at", DESCENDING)],
        name="progress_analysis_org_saved",
    )

    # ── progress_analysis_jobs ────────────────────────────────────────────────
    await db.progress_analysis_jobs.create_index(
        [("org_id", ASCENDING), ("status", ASCENDING), ("created_at", DESCENDING)],
        name="progress_job_org_status",
    )
    await db.progress_analysis_jobs.create_index(
        [
            ("org_id", ASCENDING),
            ("before_timeline_id", ASCENDING),
            ("after_timeline_id", ASCENDING),
            ("status", ASCENDING),
        ],
        name="progress_job_timeline_pair",
    )

    # ── construction_progress_snapshots (AI floor-progress cache) ────────────
    await db.construction_progress_snapshots.create_index(
        [("orgId", ASCENDING), ("floorId", ASCENDING), ("snapshotDate", DESCENDING)],
        name="construction_progress_floor_date",
    )
    await db.construction_progress_snapshots.create_index(
        [("orgId", ASCENDING), ("projectId", ASCENDING), ("snapshotDate", DESCENDING)],
        name="construction_progress_project_date",
    )

    # ── construction_progress_reviews (human accuracy judgments — T3) ────────
    await db.construction_progress_reviews.create_index(
        [("orgId", ASCENDING), ("floorId", ASCENDING), ("createdAt", DESCENDING)],
        name="construction_progress_reviews_floor",
    )
    await db.construction_progress_reviews.create_index(
        [("orgId", ASCENDING), ("snapshotId", ASCENDING)],
        name="construction_progress_reviews_snapshot",
    )

    # ── construction_progress_analyze_jobs (background floor re-analysis) ────
    await db.construction_progress_analyze_jobs.create_index(
        [("orgId", ASCENDING), ("floorId", ASCENDING), ("status", ASCENDING), ("createdAt", DESCENDING)],
        name="cp_analyze_job_floor_status",
    )
    await db.construction_progress_analyze_jobs.create_index(
        [("orgId", ASCENDING), ("status", ASCENDING), ("heartbeatAt", ASCENDING)],
        name="cp_analyze_job_heartbeat",
    )

    # ── construction_progress_scope (activity selection per floor) ──────────
    await db.construction_progress_scope.create_index(
        [("orgId", ASCENDING), ("floorId", ASCENDING)],
        name="cp_scope_floor",
        unique=True,
    )

    # ── construction_progress_project_jobs (whole-project analysis) ──────────
    await db.construction_progress_project_jobs.create_index(
        [("orgId", ASCENDING), ("projectId", ASCENDING), ("state", ASCENDING), ("createdAt", DESCENDING)],
        name="cp_project_job_project_state",
    )
    await db.construction_progress_project_jobs.create_index(
        [("state", ASCENDING), ("heartbeatAt", ASCENDING)],
        name="cp_project_job_heartbeat",
    )

    # ── tower_import_jobs (copying a tower in the background) ────────────────
    await db.tower_import_jobs.create_index(
        [("orgId", ASCENDING), ("state", ASCENDING), ("finishedAt", DESCENDING)], name="tower_import_org_state",
    )

    # ── capture_derived_views (equirect→perspective cache — T4) ─────────────
    await db.capture_derived_views.create_index(
        [("orgId", ASCENDING), ("captureId", ASCENDING), ("rigVersion", ASCENDING)],
        name="capture_derived_views_key",
        unique=True,
    )

    # ── capture_stitch_jobs (background 360 stitching) ───────────────────────
    # The dedupKey lookup is the in-flight guard that stops a retried upload from
    # starting a second stitch of the same bytes, so it runs on every raw upload.
    await db.capture_stitch_jobs.create_index(
        [("orgId", ASCENDING), ("dedupKey", ASCENDING), ("status", ASCENDING)],
        name="stitch_jobs_dedup_status",
    )
    await db.capture_stitch_jobs.create_index(
        [("status", ASCENDING), ("heartbeatAt", ASCENDING)],
        name="stitch_jobs_status_heartbeat",
    )
    # Lets a finished job find its capture document to patch the panorama onto.
    await db.captures.create_index(
        [("stitchJobId", ASCENDING), ("orgId", ASCENDING)],
        name="captures_stitch_job",
        sparse=True,
    )

    # ── drishti_conversations (AI assistant chat history) ─────────────────────
    await db.drishti_conversations.create_index(
        [("orgId", ASCENDING), ("userId", ASCENDING), ("updatedAt", DESCENDING)],
        name="drishti_conversations_user_recent",
    )
    await db.drishti_conversations.create_index(
        [("orgId", ASCENDING), ("projectId", ASCENDING), ("updatedAt", DESCENDING)],
        name="drishti_conversations_project_recent",
    )

    logger.info("All MongoDB indexes created successfully.")
