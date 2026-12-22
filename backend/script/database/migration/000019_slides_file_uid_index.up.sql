-- Slides are always read per file (Subtitles page, bookmark search); avoid full table scans.
-- If this fails (migration 19 dirty): DROP INDEX CONCURRENTLY IF EXISTS idx_slides_file_uid; migrate force 18; restart.
CREATE INDEX CONCURRENTLY idx_slides_file_uid ON slides (file_uid, order_number);
