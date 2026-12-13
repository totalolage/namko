import * as Schema from "effect/Schema";

/** A failure that maps directly to an HTTP status and JSON body. */
export class ApiError extends Schema.TaggedError<ApiError, { readonly brand: unique symbol }>()(
  "ApiError",
  {
    status: Schema.Int,
    body: Schema.Record(Schema.String, Schema.Json),
  },
) {}

export const isApiError = Schema.is(ApiError);

export const signedOut = ApiError.make({ status: 401, body: { status: "signed-out" } });
export const invalid = ApiError.make({ status: 400, body: { error: "invalid" } });
export const notFound = ApiError.make({ status: 404, body: { error: "not-found" } });
export const forbidden = ApiError.make({ status: 403, body: { error: "forbidden" } });
export const membershipError = (
  error: "membership-stale" | "membership-revoked" | "not-a-member",
) => ApiError.make({ status: 403, body: { error } });
