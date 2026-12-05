export interface ApiRequest<TBody> {
  body: TBody;
}

export interface ApiDataResponse<TData> {
  data: TData;
}

export interface ApiListResponse<TItem> {
  data: TItem[];
  nextCursor: string | null;
}
