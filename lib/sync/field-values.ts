// A project item's field values, read back into the cache's columns (§4.1).
// Separate from the source so a mapping change and a scan can be read (and
// tested) without the GraphQL client.
import type { ProjectFieldMap, Role } from "./field-map";
import type { SnapshotProjectItem } from "./types";

type FieldValueNode = { optionId?: string; iterationId?: string; field?: { id?: string; name?: string } };

/**
 * Set a project item's values from GraphQL field values (§4.1): every
 * single-select and iteration value goes into `dims` by field ID (so a remap
 * needs no new scan), and the fields mapped to
 * Status, Priority and Sprint also set those columns. A value belongs to a
 * role when its field's ID is the mapped field's ID (the name only when the
 * node carries no ID), so a renamed field still maps.
 */
export function applyFieldValues(row: SnapshotProjectItem, values: (FieldValueNode | null)[], map: ProjectFieldMap) {
  const is = (fv: FieldValueNode, role: Role) => {
    const ref = map[role];
    if (!ref) return false;
    return fv.field?.id ? fv.field.id === ref.id : fv.field?.name === ref.name;
  };
  const dims: Record<string, string> = {};
  for (const fv of values) {
    if (!fv) continue;
    if (fv.optionId) {
      if (fv.field?.id) dims[fv.field.id] = fv.optionId;
      if (is(fv, "status")) row.statusOpt = fv.optionId;
      else if (is(fv, "priority")) row.priorityOpt = fv.optionId;
    } else if (fv.iterationId) {
      if (fv.field?.id) dims[fv.field.id] = fv.iterationId;
      if (!is(fv, "sprint")) continue;
      // Only the mapped Sprint field sets this; other iteration fields on the
      // project would otherwise clobber it.
      row.releaseIter = fv.iterationId;
    }
  }
  if (Object.keys(dims).length) row.dims = dims;
}
