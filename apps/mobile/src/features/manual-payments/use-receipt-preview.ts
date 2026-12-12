import * as React from "react";
import { useManualReceiptQuery } from "./queries";
import { isManualReceiptMimeType, type ManualReceipt } from "./model";

export interface ReceiptPreviewData {
  /** A data URL the native image component can render directly. */
  uri: string;
  name: string;
  mimeType: ManualReceipt["mimeType"];
  base64: string;
  image: boolean;
}

export function useReceiptPreview(id: string) {
  const instanceId = React.useId();
  const [requested, setRequested] = React.useState(false);
  const query = useManualReceiptQuery(id, instanceId, requested);

  const preview: ReceiptPreviewData | null = React.useMemo(() => {
    if (!requested || !query.data) return null;
    if (!isManualReceiptMimeType(query.data.mimeType) || query.data.base64.length === 0)
      return null;
    return {
      uri: `data:${query.data.mimeType};base64,${query.data.base64}`,
      name: query.data.originalName,
      mimeType: query.data.mimeType,
      base64: query.data.base64,
      image: query.data.mimeType === "image/png" || query.data.mimeType === "image/jpeg",
    };
  }, [query.data, requested]);

  const failed = requested && (Boolean(query.error) || (preview === null && Boolean(query.data)));
  return {
    preview,
    pending: requested && query.isFetching,
    failed,
    open: () => {
      if (query.error) void query.refetch();
      setRequested(true);
    },
    close: () => setRequested(false),
  };
}
