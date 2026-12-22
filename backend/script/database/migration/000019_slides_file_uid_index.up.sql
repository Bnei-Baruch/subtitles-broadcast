-- Slides are always read per file (Subtitles page, bookmark search); avoid full table scans.
CREATE INDEX CONCURRENTLY idx_slides_file_uid ON slides (file_uid, order_number);
