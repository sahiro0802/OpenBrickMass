-- One revision per public-data change. No contributor data is copied.
-- The random epoch detects a different/reset database.
CREATE TABLE public_dataset_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  epoch TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>=0)
);
INSERT INTO public_dataset_state
VALUES (1,lower(hex(randomblob(16))),CASE WHEN EXISTS(
  SELECT 1 FROM measurements WHERE status='approved' AND part_id IS NOT NULL
) THEN 1 ELSE 0 END);

-- Latest change per public measurement, including withdrawal tombstones.
-- Bootstrap existing approved rows at revision 1, without importing any data.
CREATE TABLE public_dataset_changes (
  measurement_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL
);
CREATE INDEX public_dataset_changes_revision ON public_dataset_changes(revision,measurement_id);
CREATE INDEX measurements_public_part_id ON measurements(status,part_id,id);
INSERT INTO public_dataset_changes(measurement_id,revision)
SELECT id,1 FROM measurements WHERE status='approved' AND part_id IS NOT NULL;

CREATE TRIGGER public_dataset_insert AFTER INSERT ON measurements
WHEN NEW.status='approved' AND NEW.part_id IS NOT NULL
BEGIN
  UPDATE public_dataset_state SET revision=revision+1 WHERE singleton=1;
  INSERT INTO public_dataset_changes VALUES (NEW.id,(SELECT revision FROM public_dataset_state WHERE singleton=1))
  ON CONFLICT(measurement_id) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER public_dataset_remove AFTER UPDATE OF status,part_id,id ON measurements
WHEN OLD.status='approved' AND OLD.part_id IS NOT NULL
AND (NEW.status!='approved' OR NEW.part_id IS NULL OR NEW.id!=OLD.id)
BEGIN
  UPDATE public_dataset_state SET revision=revision+1 WHERE singleton=1;
  INSERT INTO public_dataset_changes VALUES (OLD.id,(SELECT revision FROM public_dataset_state WHERE singleton=1))
  ON CONFLICT(measurement_id) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER public_dataset_update AFTER UPDATE OF id,part_id,color,variant,material,quantity,total_g,resolution_g,confidence,created_at,status ON measurements
WHEN NEW.status='approved' AND NEW.part_id IS NOT NULL AND (
  OLD.status!='approved' OR OLD.part_id IS NULL OR OLD.id IS NOT NEW.id
  OR OLD.part_id IS NOT NEW.part_id OR OLD.color IS NOT NEW.color
  OR OLD.variant IS NOT NEW.variant OR OLD.material IS NOT NEW.material
  OR OLD.quantity IS NOT NEW.quantity OR OLD.total_g IS NOT NEW.total_g
  OR OLD.resolution_g IS NOT NEW.resolution_g OR OLD.confidence IS NOT NEW.confidence
  OR OLD.created_at IS NOT NEW.created_at
)
BEGIN
  UPDATE public_dataset_state SET revision=revision+1 WHERE singleton=1;
  INSERT INTO public_dataset_changes VALUES (NEW.id,(SELECT revision FROM public_dataset_state WHERE singleton=1))
  ON CONFLICT(measurement_id) DO UPDATE SET revision=excluded.revision;
END;

CREATE TRIGGER public_dataset_delete AFTER DELETE ON measurements
WHEN OLD.status='approved' AND OLD.part_id IS NOT NULL
BEGIN
  UPDATE public_dataset_state SET revision=revision+1 WHERE singleton=1;
  INSERT INTO public_dataset_changes VALUES (OLD.id,(SELECT revision FROM public_dataset_state WHERE singleton=1))
  ON CONFLICT(measurement_id) DO UPDATE SET revision=excluded.revision;
END;
