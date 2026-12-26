import axios from 'axios';

export const getApiBaseUrl = (viteApiUrl: string | undefined = import.meta.env.VITE_API_URL): string => {
  if (viteApiUrl) {
    const base = viteApiUrl.replace(/\/$/, '');
    return base.endsWith('/api') ? base : `${base}/api`;
  }
  return '/api';
};

declare module 'axios' {
  export interface AxiosRequestConfig {
    skipAuthRedirect?: boolean;
    _retry?: boolean;
  }
}

const getCookie = (name: string): string | null => {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
};

const api = axios.create({
  baseURL: getApiBaseUrl(),
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 20000, // 20 second timeout for complex Neon database aggregations
});

let refreshPromise: Promise<string | null> | null = null;

export const refreshAccessToken = async (): Promise<string | null> => {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const csrfToken = getCookie('csrf_token');
      const headers: Record<string, string> = {};
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;

      const res = await axios.post(
        `${getApiBaseUrl()}/auth/refresh`,
        {},
        { withCredentials: true, headers }
      );
      const newAccessToken = res.data?.data?.accessToken as string | undefined;
      if (newAccessToken) {
        localStorage.setItem('token', newAccessToken);
        return newAccessToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
};

// Add token & CSRF cookie header to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const method = (config.method || 'get').toLowerCase();
  if (['post', 'put', 'patch', 'delete'].includes(method)) {
    const csrfToken = getCookie('csrf_token');
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

// Add response error handling with silent refresh on 401 (BUG-10)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && originalRequest) {
      const url = originalRequest.url || '';
      const isAuthEndpoint =
        url.includes('/auth/login') ||
        url.includes('/auth/register') ||
        url.includes('/auth/refresh') ||
        url.includes('/auth/verify-') ||
        url.includes('/auth/forgot-password') ||
        url.includes('/auth/reset-password') ||
        url.includes('/auth/oauth');

      const skipRedirect = originalRequest.skipAuthRedirect;

      if (!isAuthEndpoint && !originalRequest._retry) {
        originalRequest._retry = true;
        const newToken = await refreshAccessToken();
        if (newToken) {
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers.Authorization = `Bearer ${newToken}`;
          return api(originalRequest);
        }
      }

      // Do NOT trigger full page reload if 401 came from an auth endpoint or request set skipAuthRedirect
      if (!isAuthEndpoint && !skipRedirect) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        if (window.location.pathname !== '/login') {
          window.location.href = '/login?reason=session_expired';
        }
      }
    }

    // Log error for debugging
    console.error('API Error:', {
      url: error.config?.url,
      method: error.config?.method,
      status: error.response?.status,
      data: error.response?.data,
      message: error.message
    });

    return Promise.reject(error);
  }
);

// Auth
export const getMe = (config?: { skipAuthRedirect?: boolean }) => api.get('/auth/me', config);

export const register = (data: { email: string; username: string; fullName: string; password: string }) =>
  api.post('/auth/register', data);

export const login = (data: { email: string; password: string }) =>
  api.post('/auth/login', data);

export const verifyMfaLogin = (mfaChallengeToken: string, code: string) =>
  api.post('/auth/login/2fa', { mfaChallengeToken, code });

export const verifyEmail = (token: string) =>
  api.post('/auth/verify-email', { token });

export const resendVerification = (email: string) =>
  api.post('/auth/resend-verification', { email });

export const verifyOtp = (email: string, otp: string) =>
  api.post('/auth/verify-otp', { email, otp });

export const resendOtp = (email: string) =>
  api.post('/auth/resend-otp', { email });

export const forgotPassword = (email: string, mode: 'link' | 'otp' = 'link') =>
  api.post('/auth/forgot-password', { email, mode });

export const resetPassword = (token: string, newPassword: string, email?: string) =>
  api.post('/auth/reset-password', { token, newPassword, email });

export const initiateOAuth = (provider: 'google' | 'microsoft') =>
  api.get(`/auth/oauth/${provider}/init`);

export const handleOAuthCallback = (provider: 'google' | 'microsoft', code: string, state: string) =>
  api.post(`/auth/oauth/${provider}/callback`, { code, state });

export const logout = () => {
  const csrfToken = getCookie('csrf_token');
  return api.post('/auth/logout', {}, {
    skipAuthRedirect: true,
    headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : undefined,
  });
};

// Logs
export const createLog = (entryText: string) =>
  api.post('/logs', { entryText });

export const getMyLogs = (limit?: number) =>
  api.get('/logs/my', { params: { limit } });

export const updateLog = (logId: string, entryText: string) =>
  api.put(`/logs/${logId}`, { entryText });

export const getLogSuggestions = () =>
  api.get('/logs/suggestions');

export const getProductivityInsights = () =>
  api.get('/logs/insights');

// Teams
export const createTeam = (teamName: string, description: string, isPublic?: boolean, maxTeamSize?: number, parentTeamId?: string, department?: string, teamType?: string) =>
  api.post('/teams', { teamName, description, isPublic, maxTeamSize, parentTeamId, department, teamType });

export const getMyTeams = () =>
  api.get('/teams/my');

export const getAllTeams = (options?: { skipAuthRedirect?: boolean }) =>
  api.get('/teams', { skipAuthRedirect: true, ...options });

export const getSubTeams = (teamId: string) =>
  api.get(`/teams/${teamId}/sub-teams`);

export const getTeamPreview = (teamId: string) =>
  api.get(`/teams/${teamId}/preview`);

export const getTeamWorkSubmissions = (teamId: string, date?: string) =>
  api.get(`/teams/${teamId}/work-submissions`, { params: date ? { date } : undefined });

export const getContextDashboard = (teamId: string) =>
  api.get(`/teams/${teamId}/context-dashboard`);

export const getWorklog = (teamId: string, limit?: number) =>
  api.get(`/teams/${teamId}/worklog`, { params: { limit } });

export const getAttention = (teamId: string) =>
  api.get(`/teams/${teamId}/attention`);

export const getMyAttention = () =>
  api.get('/attention/me');

export const getTeamAttentionDetails = (teamId: string) =>
  api.get(`/attention/teams/${teamId}`, { timeout: 35000 });

export const getClassroomAttentionDetails = (teamId: string) =>
  api.get(`/attention/classrooms/${teamId}`, { timeout: 35000 });


export const createWorkEntry = (teamId: string, entryText: string) =>
  api.post('/work-entries', { teamId, entryText });

export const getTodaysWorkEntries = (teamId: string) =>
  api.get('/work-entries/today', { params: { teamId } });

export const summarizeWork = (teamId: string) =>
  api.post('/work-entries/summarize', { teamId });

export const submitWork = (teamId: string, confirmedSummary: string, aiSummary?: string) =>
  api.post('/work-entries/submit', { teamId, confirmedSummary, aiSummary });

export const getWorkHistory = (teamId: string, limit?: number) =>
  api.get('/work-entries/history', { params: { teamId, limit } });

export const getDepartments = () =>
  api.get('/teams/departments');

export const getTeamMembers = (teamId: string) =>
  api.get(`/teams/${teamId}/members`);

export const addTeamMember = (teamId: string, userId: string, role?: string) =>
  api.post(`/teams/${teamId}/members`, { userId, role });

export const removeTeamMember = (teamId: string, userId: string) =>
  api.delete(`/teams/${teamId}/members/${userId}`);

export const updateMemberRole = (teamId: string, userId: string, role: string) =>
  api.put(`/teams/${teamId}/members/${userId}/role`, { role });

export const updateMemberPermissions = (teamId: string, userId: string, permissions: any) =>
  api.put(`/teams/${teamId}/members/${userId}/permissions`, { permissions });

export const inviteByEmail = (teamId: string, email: string) =>
  api.post(`/teams/${teamId}/invite`, { email });

export const requestJoinTeam = (teamId: string) =>
  api.post(`/teams/${teamId}/join`);

export const getJoinRequests = (teamId: string) =>
  api.get(`/teams/${teamId}/join-requests`);

export const getMyJoinRequests = () =>
  api.get('/join-requests/my');

export const approveJoinRequest = (requestId: string) =>
  api.post(`/join-requests/${requestId}/approve`);

export const rejectJoinRequest = (requestId: string) =>
  api.post(`/join-requests/${requestId}/reject`);

export const leaveTeam = (teamId: string) =>
  api.post(`/teams/${teamId}/leave`);

export const updateTeamSettings = (teamId: string, settings: any) =>
  api.put(`/teams/${teamId}/settings`, settings);

export const deleteTeam = (teamId: string) =>
  api.delete(`/teams/${teamId}`);

export const transferTeamOwnership = (teamId: string, newOwnerId: string) =>
  api.post(`/teams/${teamId}/transfer-ownership`, { newOwnerId });

export const getMyInvites = () =>
  api.get('/invites/my');

export const acceptInvite = (inviteId: string) =>
  api.post(`/invites/${inviteId}/accept`);

export const rejectInvite = (inviteId: string) =>
  api.post(`/invites/${inviteId}/reject`);

export const searchTeams = (query: string) =>
  api.get('/teams/search', { params: { q: query } });

export const getAllUsers = () =>
  api.get('/users');

// Projects
export const createProject = (data: any) =>
  api.post('/projects', data);

export const getMyProjects = () =>
  api.get('/projects/my');

export const globalSearch = (q: string) =>
  api.get('/search', { params: { q } });

export const getPublicProjects = () =>
  api.get('/projects/public');

export const getTeamProjects = (teamId: string) =>
  api.get(`/teams/${teamId}/projects`);

export const updateProject = (projectId: string, data: any) =>
  api.put(`/projects/${projectId}`, data);

export const deleteProject = (projectId: string) =>
  api.delete(`/projects/${projectId}`);

export const analyzeProject = (data: any) =>
  api.post('/projects/analyze', data, { timeout: 30000 });

export const createTask = (projectId: string, data: any) =>
  api.post(`/projects/${projectId}/tasks`, data);

export const getProjectTasks = (projectId: string) =>
  api.get(`/projects/${projectId}/tasks`);

export const updateTask = (taskId: string, data: any) =>
  api.put(`/tasks/${taskId}`, data);

export const deleteTask = (taskId: string) =>
  api.delete(`/tasks/${taskId}`);

export const getMyTasks = () =>
  api.get('/tasks/my');

export const submitTaskForReview = (taskId: string, notes?: string) =>
  api.post(`/tasks/${taskId}/submit`, { notes });

export const approveTask = (taskId: string) =>
  api.post(`/tasks/${taskId}/approve`);

export const withdrawTaskFromReview = (taskId: string) =>
  api.post(`/tasks/${taskId}/withdraw`);

export const requestTaskChanges = (taskId: string, reason: string) =>
  api.post(`/tasks/${taskId}/request-changes`, { reason });

export const createBatchTeamTasks = (classId: string, data: any) =>
  api.post(`/classrooms/${classId}/batch-tasks`, data);

export const searchClassroomMembers = (classId: string, queryStr?: string) =>
  api.get(`/classrooms/${classId}/members/search`, { params: { q: queryStr } });

// Leaderboard
export const getLeaderboard = (period?: string) =>
  api.get('/leaderboard', { params: { period } });

// SOS Hub
export const createBlocker = (data: any) =>
  api.post('/blockers', data);

export const getTeamBlockers = (teamId: string) =>
  api.get(`/teams/${teamId}/blockers`);

export const updateBlocker = (blockerId: string, data: any) =>
  api.put(`/blockers/${blockerId}`, data);

export const sendMessage = (blockerId: string, messageText: string) =>
  api.post(`/blockers/${blockerId}/messages`, { messageText });

export const getMessages = (blockerId: string) =>
  api.get(`/blockers/${blockerId}/messages`);

export const getAIAdvice = (blockerId: string) =>
  api.get(`/blockers/${blockerId}/ai-advice`);

export const autoResolveBlocker = (blockerId: string) =>
  api.post(`/blockers/${blockerId}/auto-resolve`);

export const chatWithAI = (message: string, context: string) =>
  api.post('/ai/chat', { message, context });

export const sendAIAssistantMessage = (
  message: string,
  scopeType?: string,
  scopeId?: string,
  pageContext?: { path?: string; classId?: string | null; teamId?: string | null; projectId?: string | null }
) => api.post('/ai/assistant', { message, scopeType, scopeId, pageContext });


// Goals
export const createGoal = (data: any) =>
  api.post('/goals', data);

export const getGoals = (params?: string) =>
  api.get(`/goals${params || ''}`);

export const getGoalHierarchy = (params?: string) =>
  api.get(`/goals/hierarchy${params || ''}`);

export const getGoalProgress = (goalId: string) =>
  api.get(`/goals/${goalId}/progress`);

export const getGoalEvidence = (goalId: string) =>
  api.get(`/goals/${goalId}/evidence`);

export const updateGoal = (goalId: string, data: any) =>
  api.put(`/goals/${goalId}`, data);

export const deleteGoal = (goalId: string) =>
  api.delete(`/goals/${goalId}`);

export const submitGoalForReview = (goalId: string, requestedStatus?: string) =>
  api.post(`/goals/${goalId}/submit-review`, requestedStatus ? { requestedStatus } : {});

export const withdrawGoalReview = (goalId: string) =>
  api.post(`/goals/${goalId}/withdraw`);

export const approveGoal = (goalId: string) =>
  api.post(`/goals/${goalId}/approve`);

export const returnGoal = (goalId: string, status?: string) =>
  api.post(`/goals/${goalId}/return`, status ? { status } : {});

export const approveGoalCreation = (goalId: string) =>
  api.post(`/goals/${goalId}/approve-creation`);

export const rejectGoalCreation = (goalId: string) =>
  api.post(`/goals/${goalId}/reject-creation`);

// Approvals inbox: everything the current user may approve (also used by the future Review inbox).
export const getPendingApprovals = (params?: { limit?: number; offset?: number }) =>
  api.get('/approvals/pending', { params });

export const getApprovalTaskView = (taskId: string) => api.get(`/approvals/tasks/${taskId}`);

export const getApprovalGoalView = (goalId: string) => api.get(`/approvals/goals/${goalId}`);

// Profile
export const getMyProfile = () =>
  api.get('/users/me');

export const updateMyProfile = (data: Record<string, any>) =>
  api.put('/users/me/profile', data);

export const changePassword = (currentPassword: string, newPassword: string) =>
  api.post('/users/me/change-password', { current_password: currentPassword, new_password: newPassword });

export const getMySessions = () =>
  api.get('/users/me/sessions');

export const revokeMySession = (tokenId: string) =>
  api.delete(`/users/me/sessions/${tokenId}`);

export const requestEmailChange = (newEmail: string, currentPassword: string) =>
  api.post('/users/me/request-email-change', { new_email: newEmail, current_password: currentPassword });

export const resendEmailChangeVerification = () =>
  api.post('/users/me/resend-email-change-verification');

export const verifyEmailChange = (token: string) =>
  api.post('/auth/verify-email-change', { token });

export const requestPhoneVerification = (phoneNumber: string) =>
  api.post('/users/me/request-phone-verification', { phone_number: phoneNumber });

export const resendPhoneVerification = () =>
  api.post('/users/me/resend-phone-verification');

export const verifyPhone = (code: string) =>
  api.post('/users/me/verify-phone', { code });

export const uploadAvatar = (formData: FormData) => {
  const uploadApi = axios.create({
    baseURL: getApiBaseUrl(),
    timeout: 30000,
  });

  uploadApi.interceptors.request.use((config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });

  return uploadApi.post('/users/me/avatar', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });
};

export const setPresetAvatar = (preset_id: string) =>
  api.post('/users/me/avatar/preset', { preset_id });

export const deleteAvatar = () =>
  api.delete('/users/me/avatar');

// Notifications
export const getMyNotifications = (limit = 20, offset = 0) =>
  api.get(`/notifications?limit=${limit}&offset=${offset}`);

export const markNotificationRead = (notificationId: string) =>
  api.put(`/notifications/${notificationId}/read`);

export const markAllNotificationsRead = () =>
  api.put('/notifications/read-all');

export const getNotificationPreferences = () =>
  api.get('/notifications/preferences');

export const updateNotificationPreferences = (updates: Record<string, boolean>) =>
  api.put('/notifications/preferences', updates);

// Chat V1
export const getChatConversations = () =>
  api.get('/chat/conversations');

export const createDirectConversation = (otherUserId: string) =>
  api.post('/chat/conversations/direct', { other_user_id: otherUserId });

export const createTeamConversation = (teamId: string) =>
  api.post(`/chat/conversations/team/${teamId}`);

export const getChatMessages = (conversationId: string, cursor?: string, limit?: number) =>
  api.get(`/chat/conversations/${conversationId}/messages`, { params: { cursor, limit } });

export const sendChatMessage = (conversationId: string, body: string) =>
  api.post(`/chat/conversations/${conversationId}/messages`, { body });

export const markConversationRead = (conversationId: string) =>
  api.post(`/chat/conversations/${conversationId}/read`);

// Analytics Hub
export const getAnalyticsScopes = () =>
  api.get('/analytics/scopes');

export const getClassAnalytics = (classId: string) =>
  api.get(`/analytics/classes/${classId}`);

export const getTeamAnalytics = (teamId: string) =>
  api.get(`/analytics/teams/${teamId}`);

export const getMemberAnalytics = (memberId: string, teamId?: string) =>
  api.get(`/analytics/members/${memberId}`, { params: teamId ? { teamId } : undefined });

// Project Collaboration
export const requestProjectCollaboration = (projectId: string) =>
  api.post(`/projects/${projectId}/collaborate`);

// Help Center Documentation
export const getHelpDocs = () =>
  api.get('/help/docs');

export const searchHelpDocs = (q: string) =>
  api.get('/help/search', { params: { q } });

export const acceptProjectCollaboration = (projectId: string, targetUserId: string) =>
  api.post(`/projects/${projectId}/collaboration/${targetUserId}/accept`);

export const rejectProjectCollaboration = (projectId: string, targetUserId: string) =>
  api.post(`/projects/${projectId}/collaboration/${targetUserId}/reject`);

export const revokeProjectCollaboration = (projectId: string, targetUserId: string) =>
  api.post(`/projects/${projectId}/collaboration/${targetUserId}/revoke`);

export const getProjectCollaborators = (projectId: string) =>
  api.get(`/projects/${projectId}/collaborators`);

// User Feedback & Support
export const createFeedback = (data: any) =>
  api.post('/feedback', data);

export const getMyFeedback = () =>
  api.get('/feedback/my');

export const getFeedbackByReferenceId = (referenceId: string) =>
  api.get(`/feedback/${referenceId}`);

export const addFeedbackMessage = (referenceId: string, message: string, isInternal?: boolean, attachment?: any) =>
  api.post(`/feedback/${referenceId}/messages`, { message, is_internal: isInternal, attachment });

export const reopenTicket = (referenceId: string, reason?: string) =>
  api.post(`/feedback/${referenceId}/reopen`, { reason });

export const downloadAttachment = (referenceId: string, attachmentId: string) =>
  api.get(`/feedback/${referenceId}/attachments/${attachmentId}`, { responseType: 'blob' });

export const getAdminTickets = (params?: { status?: string; severity?: string; report_type?: string; search?: string; page?: number; limit?: number }) =>
  api.get('/admin/tickets', { params });

export const getAdminDashboardMetrics = () =>
  api.get('/admin/dashboard');

export const updateTicketStatus = (referenceId: string, status: string, resolution_notes?: string, change_reason?: string) =>
  api.patch(`/admin/tickets/${referenceId}/status`, { status, resolution_notes, change_reason });

export const assignTicket = (referenceId: string, assigned_to: string) =>
  api.patch(`/admin/tickets/${referenceId}/assign`, { assigned_to });

export const getPlatformAnalytics = (params?: { period?: string; startDate?: string; endDate?: string }) =>
  api.get('/admin/analytics/platform', { params });

// Audit & Activity Report Exporter
export const getAuditReport = (teamId: string) =>
  api.get(`/teams/${teamId}/audit-report`);

export const downloadAuditReportCsv = async (teamId: string, teamName?: string) => {
  const response = await api.get(`/teams/${teamId}/audit-report?format=csv`, {
    responseType: 'blob',
  });
  const url = window.URL.createObjectURL(new Blob([response.data], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  const safeName = (teamName || 'team').replace(/[^a-zA-Z0-9_-]/g, '_');
  link.setAttribute('download', `CommandCenter_Audit_${safeName}_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  link.parentNode?.removeChild(link);
  window.URL.revokeObjectURL(url);
};

// Living CommandCenter (Targets 7–13)
export const upsertMemberCheckIn = (teamId: string, data: { status: 'on_track' | 'need_help' | 'blocked' | 'need_review'; note?: string }) =>
  api.put(`/teams/${teamId}/check-in`, data);

export const getTeamCheckIns = (teamId: string) =>
  api.get(`/teams/${teamId}/check-ins`);

export const getTeamWeeklyReview = (teamId: string) =>
  api.get(`/teams/${teamId}/weekly-review`);

export const getLivingSummary = (teamId?: string) =>
  api.get('/living-summary', { params: teamId ? { teamId } : undefined });

// Pre-Launch: TOTP 2FA, PWA Push & External Connectors
export const get2FAStatus = () => api.get('/auth/2fa/status');
export const setup2FA = () => api.post('/auth/2fa/setup');
export const verify2FA = (code: string) => api.post('/auth/2fa/verify', { code });
export const disable2FA = (data: { currentPassword?: string; code: string }) =>
  api.post('/auth/2fa/disable', data);
export const regenerate2FARecoveryCodes = (data: { currentPassword?: string; code: string }) =>
  api.post('/auth/2fa/recovery-codes/regenerate', data);
export const getConnectorsStatus = () => api.get('/connectors/status');

export default api;

