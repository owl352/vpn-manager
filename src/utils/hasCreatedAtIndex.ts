import { DASH_CREATED_AT_FIELD, DASH_SORT_ASC } from '../constants.ts';
import type { IndexedSchema } from '../types.ts';

/** True when the schema has a single-property ascending `$createdAt` index. */
export function hasCreatedAtIndex(schema: IndexedSchema): boolean {
  return (
    schema.indices?.some((index) => {
      const [property] = index.properties;
      return (
        index.properties.length === 1 && property?.[DASH_CREATED_AT_FIELD] === DASH_SORT_ASC
      );
    }) ?? false
  );
}
