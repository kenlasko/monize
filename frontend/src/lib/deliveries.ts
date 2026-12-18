import apiClient from './api';
import type {
  AddDeliveryEventData,
  DeliveryListState,
  DeliveryView,
  StartTrackingData,
  UnmatchedDeliveryEventView,
  UpdateDeliveryData,
} from '@/types/delivery';

/** Deliveries routes (docs/specs/delivery-tracking.md section 8). Reads are not cached: a status moves under the reader. */
export const deliveriesApi = {
  list: async (state: DeliveryListState = 'active'): Promise<DeliveryView[]> => {
    const response = await apiClient.get<DeliveryView[]>('/deliveries', { params: { state } });
    return response.data;
  },

  forTransaction: async (transactionId: string): Promise<DeliveryView[]> => {
    const response = await apiClient.get<DeliveryView[]>(`/deliveries/transaction/${transactionId}`);
    return response.data;
  },

  listUnmatched: async (): Promise<UnmatchedDeliveryEventView[]> => {
    const response = await apiClient.get<UnmatchedDeliveryEventView[]>('/deliveries/unmatched');
    return response.data;
  },

  startTracking: async (data: StartTrackingData): Promise<DeliveryView> => {
    const response = await apiClient.post<DeliveryView>('/deliveries', data);
    return response.data;
  },

  update: async (id: string, data: UpdateDeliveryData): Promise<DeliveryView> => {
    const response = await apiClient.patch<DeliveryView>(`/deliveries/${id}`, data);
    return response.data;
  },

  addEvent: async (id: string, data: AddDeliveryEventData): Promise<DeliveryView> => {
    const response = await apiClient.post<DeliveryView>(`/deliveries/${id}/events`, data);
    return response.data;
  },

  stopTracking: async (id: string): Promise<void> => {
    await apiClient.delete(`/deliveries/${id}`);
  },

  linkEvent: async (eventId: string, transactionId: string): Promise<DeliveryView> => {
    const response = await apiClient.post<DeliveryView>(`/deliveries/events/${eventId}/link`, { transactionId });
    return response.data;
  },

  dismissEvent: async (eventId: string): Promise<void> => {
    await apiClient.post(`/deliveries/events/${eventId}/dismiss`);
  },

  removeEvent: async (eventId: string): Promise<void> => {
    await apiClient.delete(`/deliveries/events/${eventId}`);
  },
};
