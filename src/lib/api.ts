import type {
  OrderStatus,
  Orientation,
  PageRangeType,
  PaperSize,
  PrintMode,
  PrintOrderRecord,
  PrintingRates,
} from '../shared/printUtils.ts';

export interface AdminSummary {
  totalEarnings: number;
  completedEarnings: number;
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  cancelledOrders: number;
}

export interface AdminStatusResponse {
  configured: boolean;
  envManaged: boolean;
  authenticated: boolean;
}

export interface SubmitOrderPayload {
  files: File[];
  printMode: PrintMode;
  copies: number;
  paperSize: PaperSize;
  pageRangeType: PageRangeType;
  customPages: string;
  orientation: Orientation;
  duplex: boolean;
  mobileNumber: string;
}

export async function fetchRates(): Promise<PrintingRates> {
  const res = await fetch('/api/rates');
  if (!res.ok) {
    throw new Error('Could not load printing rates.');
  }
  return (await res.json()) as PrintingRates;
}

/**
 * Submits multipart print order with real upload progress via XMLHttpRequest.
 */
export function submitPrintOrder(
  payload: SubmitOrderPayload,
  onUploadProgress?: (percent: number) => void,
): Promise<PrintOrderRecord> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    for (const file of payload.files) {
      formData.append('files', file);
    }
    formData.append('printMode', payload.printMode);
    formData.append('copies', String(payload.copies));
    formData.append('paperSize', payload.paperSize);
    formData.append('pageRangeType', payload.pageRangeType);
    formData.append('customPages', payload.customPages);
    formData.append('orientation', payload.orientation);
    formData.append('duplex', String(payload.duplex));
    formData.append('mobileNumber', payload.mobileNumber);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/orders');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onUploadProgress) {
        const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onUploadProgress(percent);
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          order?: PrintOrderRecord;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.order) {
          onUploadProgress?.(100);
          resolve(parsed.order);
        } else {
          reject(new Error(parsed.error || 'Failed to submit print request.'));
        }
      } catch {
        reject(new Error('Unexpected response from server while submitting order.'));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading documents. Please check your connection.'));
    };

    xhr.send(formData);
  });
}

export async function trackOrderById(orderId: string): Promise<PrintOrderRecord> {
  const res = await fetch(`/api/orders/track/${encodeURIComponent(orderId.trim())}`);
  const data = (await res.json()) as { order?: PrintOrderRecord; error?: string };
  if (!res.ok || !data.order) {
    throw new Error(data.error || 'Order not found.');
  }
  return data.order;
}

export async function fetchAdminStatus(token: string | null): Promise<AdminStatusResponse> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch('/api/admin/status', { headers });
  if (!res.ok) {
    throw new Error('Could not check admin status.');
  }
  return (await res.json()) as AdminStatusResponse;
}

export async function setupAdminPassword(password: string): Promise<string> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await res.json()) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Failed to set up admin password.');
  }
  return data.token;
}

export async function loginAdmin(password: string): Promise<string> {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await res.json()) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Invalid password.');
  }
  return data.token;
}

export async function logoutAdmin(token: string): Promise<void> {
  await fetch('/api/admin/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function fetchAdminOrders(
  token: string,
  search: string,
  status: string,
): Promise<{ orders: PrintOrderRecord[]; summary: AdminSummary; rates: PrintingRates }> {
  const params = new URLSearchParams();
  if (search.trim()) params.set('search', search.trim());
  if (status && status !== 'All') params.set('status', status);

  const res = await fetch(`/api/admin/orders?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as {
    orders?: PrintOrderRecord[];
    summary?: AdminSummary;
    rates?: PrintingRates;
    error?: string;
  };
  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok || !data.orders || !data.summary || !data.rates) {
    throw new Error(data.error || 'Failed to load orders.');
  }
  return { orders: data.orders, summary: data.summary, rates: data.rates };
}

export async function patchAdminOrderStatus(
  token: string,
  orderId: string,
  status: OrderStatus,
): Promise<{ order: PrintOrderRecord; summary: AdminSummary }> {
  const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status }),
  });
  const data = (await res.json()) as {
    order?: PrintOrderRecord;
    summary?: AdminSummary;
    error?: string;
  };
  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok || !data.order || !data.summary) {
    throw new Error(data.error || 'Failed to update status.');
  }
  return { order: data.order, summary: data.summary };
}

export async function deleteAdminOrder(
  token: string,
  orderId: string,
): Promise<{ summary: AdminSummary }> {
  const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as { summary?: AdminSummary; error?: string };
  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok || !data.summary) {
    throw new Error(data.error || 'Failed to delete order.');
  }
  return { summary: data.summary };
}

export async function updateAdminRates(
  token: string,
  bwRate: number,
  colorRate: number,
): Promise<PrintingRates> {
  const res = await fetch('/api/admin/rates', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ bwRate, colorRate }),
  });
  const data = (await res.json()) as PrintingRates & { error?: string };
  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(data.error || 'Failed to update printing rates.');
  }
  return { bwRate: data.bwRate, colorRate: data.colorRate };
}

export async function downloadAdminFile(
  token: string,
  fileId: number,
  originalName: string,
): Promise<void> {
  const res = await fetch(`/api/admin/files/${fileId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw new Error('SESSION_EXPIRED');
  }
  if (!res.ok) {
    let message = 'Failed to download file.';
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData.error) message = errData.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = originalName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
