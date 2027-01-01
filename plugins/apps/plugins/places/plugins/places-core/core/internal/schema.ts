import { z } from "zod";
import { fieldsToZodObject } from "@plugins/fields/core";
import { placeFields } from "./fields";
import { placeTagsEntityRef } from "./entity-refs";
import type { Shown } from "./smart-tags";

// Wire schemas, derived from the field records: `entity.table.$inferSelect` is
// identical by construction to `z.infer` of these.

export const PlaceSchema = fieldsToZodObject(placeFields);
export type Place = z.infer<typeof PlaceSchema>;
/** A place with the tags it shows (`showPlace`): what every surface reads. */
export type ShownPlace = Shown<Place>;

export const PlaceTagSchema = fieldsToZodObject(placeTagsEntityRef.fields);
export type PlaceTag = z.infer<typeof PlaceTagSchema>;
