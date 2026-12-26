# EcoTrack API contract

Base path `/api/v1`. Send `Authorization: Bearer <Better Auth JWT>` on everything not marked Public.

- Success: `{ success: true, message, data, pagination? }`
- Error: `{ success: false, message, errors: { field: message } }`
- `pagination`: `{ page, limit, total, totalPages }` (matches the frontend's `ApiResponse<T>`)
- Lists accept `page` (default 1), `limit` (max 100), `search`, `sortBy` (allow-listed), `order=asc|desc`.
  Empty or `all` filters are ignored, as are unknown query keys.
- Status codes: 400 validation, 401 token, 403 role or blocked, 404 missing or not yours, 409 state conflict,
  413 upload too large, 429 rate limit, 502/503/504 external service.

**Checked** column: **Yes** = compared with the frontend source that uses it. **Client** = only the generic
`client.ts`/`upload.ts` behaviour was available. **No** = the calling page has not been seen, so body,
query and response field names may differ.

## Public

| Endpoint | Response `data` | Checked |
| --- | --- | --- |
| `GET /categories` | active categories: `_id, name, slug, description, image, examples, pricePerKg` | No |
| `GET /areas` | active areas: `_id, name, city, district, description` | No |
| `GET /recycling-centers` | active centers | No |
| `GET /health` (no prefix) | `{ success, message, database }` | No |
| `GET /payments/success`, `/payments/cancel` | gateway return; redirects to `/dashboard/payments/{success,failed,cancel}?requestId=` | Yes (spec) |
| `POST /webhooks/stripe` | Stripe only; signature required | n/a |

## Any signed-in, unblocked user

| Endpoint | Request | Response `data` | Checked |
| --- | --- | --- | --- |
| `GET /users/me` (blocked users too) | | profile | No |
| `PATCH /users/me` | `{ name?, phone?, image? }` | profile | No |
| `GET /notifications` | `limit` (default 50) | array of `_id, title, message, isRead, createdAt, requestId`; `unreadCount` beside `data` | Yes |
| `PATCH /notifications/:id/read`, `/notifications/read-all` | | notification / `{ updated }` | Yes |
| `POST /uploads` | multipart `image`; optional `?purpose=&requestId=` | `{ url, publicId, format, width, height, bytes, purpose }` | Client |
| `POST /ai/chat` | `{ message, history: [{ role, content }] }` | `{ reply }` | No |

## Customer

| Endpoint | Request | Response `data` | Checked |
| --- | --- | --- | --- |
| `GET /customer/dashboard` | | statistics (below) plus `totalAmountPaid`, `recentRequests` | No |
| `POST /requests` | `{ items: [{ categoryId, estimatedWeight, description?, wasteImageUrl? }], pickup: { address, areaId, preferredDate, preferredTimeSlot, instructions? } }` | request | No |
| `GET /requests/my` | `status, paymentStatus, areaId, from, to, pickupFrom, pickupTo` | requests | Yes (list fields) |
| `GET /requests/:id` | | request with `timeline`, `recyclingRecords` | No |
| `PATCH /requests/:id/cancel` | `{ reason? }` | request | No |
| `POST /payments/checkout` | `{ requestId }` | `{ url }` | No |
| `POST /payments/cancel` | `{ requestId }` | `{ cancelled }` | No |
| `GET /payments/status` | `requestId` or `sessionId` | statuses, amount, transaction | No |
| `GET /payments/my` | `status`, `search` | `requestNumber, transactionId, amount, currency, method, paidAt, status` | No |

## Operator (own assignments only)

| Endpoint | Request | Response `data` | Checked |
| --- | --- | --- | --- |
| `GET /operator/dashboard` | | statistics (below) | No |
| `GET /operator/requests` | same filters as the customer list; `search` includes customer name | requests | No |
| `GET /operator/requests/:id` | | request | No |
| `PATCH /operator/requests/:id/schedule` | `{ scheduledDate, scheduledTimeSlot }` | request | No |
| `POST /operator/requests/:id/collection` | `{ items: [{ categoryId, actualWeight }], collectedAt?, notes?, proofImageUrl? }` | request | No |
| `PATCH /operator/requests/:id/recycling` | `{ records: [{ categoryId, recyclableWeight, nonRecyclableWeight, recyclingCenterId?, processingNotes? }] }` | records | No |
| `PATCH /operator/requests/:id/complete` | | request | No |

## Admin

| Endpoint | Request | Response `data` | Checked |
| --- | --- | --- | --- |
| `GET /admin/dashboard` | `from?, to?` (`YYYY-MM-DD`) | below | **No** |
| `GET /admin/requests` | `search` (number or customer), list filters as above | requests | No |
| `GET /admin/requests/:id` | | request with `payment?` | Yes (needs `Job` type to confirm) |
| `PATCH /admin/requests/:id/assign` | `{ operatorId }` | request | Yes |
| `PATCH /admin/requests/:id/reject` | `{ reason }` | request | Yes |
| `PATCH /admin/requests/:id/cancel` | `{ reason? }` | request | No page calls it yet |
| `GET /admin/categories` | `search, status, sort=name\|price` | categories | Yes |
| `POST /admin/categories`, `PATCH /admin/categories/:id` | `{ name, description, image, pricePerKg, examples?, isActive? }` | category | Yes |
| `DELETE /admin/categories/:id` | | `{ deleted }`, or 409 if used | Yes |
| `GET /admin/areas` | `search, status, sort=name` | areas | Yes |
| `POST /admin/areas`, `PATCH /admin/areas/:id` | `{ name, city, district?, description?, isActive? }` | area | Yes |
| `DELETE /admin/areas/:id` | | `{ deleted }`, or 409 if used | Yes |
| `GET /admin/operators` | `search, status, sort=name` | operators with `isActive, assignedCount, completedCount` | Yes |
| `POST /admin/operators` | `{ name, email, phone, password, isActive? }` | operator | Yes |
| `GET /admin/operators/:id` | | operator with `stats`, `requests` | Yes |
| `PATCH /admin/operators/:id` | `{ name?, phone?, isActive? }` | operator | Yes |
| `DELETE /admin/operators/:id` | | `{ deleted }`, or 409 if used | Yes |

## Shapes

**Request:** `_id, requestNumber, createdAt, status, paymentStatus, customer{name,email,phone}, operator?,
address, areaId, areaName, city, preferredDate, timeSlot, instructions, scheduledDate, scheduledSlot,
estimatedFee, finalFee, collectionNotes, proofImage, rejectionReason, items[{categoryId, name, unitPrice,
estimatedWeight, actualWeight, description, image, processingStatus, processingNotes, recyclableWeight,
nonRecyclableWeight, centerId}]`, `collectionDate`

**Accepted input names:** pickup fields flat or under `pickup`; `timeSlot`/`preferredTimeSlot`;
`scheduledSlot`/`scheduledTimeSlot`; `image`/`wasteImageUrl`; `collectionNotes`/`notes`;
`proofImage`/`proofImageUrl`; `collectionDate`/`collectedAt`; `centerId`/`recyclingCenterId`.

**Customer and Operator statistics:** `totalRequests, pendingRequests, newAssignedRequests, scheduledPickups,
collectedRequests, completedRequests, totalWasteCollected, statusOverview[{status,count}],
categoryDistribution[{categoryId,name,requests,weight}], monthlyCollections[{month,weight,requests}]`

**Admin dashboard:**

```ts
{
  currency,
  summary: { totalCustomers, totalOperators, totalRequests, pendingRequests, scheduledPickups,
             completedRequests, totalWasteCollected, totalRecycledWaste, totalRevenue },
  charts: {
    monthlyRequests: { month, requests }[],
    monthlyRevenue: { month, revenue, payments }[],
    categoryDistribution: { categoryId, name, weight, requests }[],
    recycling: { recyclable, nonRecyclable },
    statusDistribution: { status, count }[],          // all nine statuses
  },
  monthlyCollections: { month, weight, requests }[],
  areaStatistics: { areaId, name, city, weight, requests }[],
  recyclingCenterPerformance: { centerId, name, totalWeight, recyclableWeight, nonRecyclableWeight, records }[],
}
```

Date range: whole days in `BUSINESS_TIMEZONE`, both ends included. Requests are dated by creation,
collected waste by collection, recycled waste by processing, revenue by payment confirmation.
User totals ignore the range.
