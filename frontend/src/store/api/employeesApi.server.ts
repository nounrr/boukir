import { api } from './apiSlice';
import type { Employee, CreateEmployeeData } from '../../types';
import type { EmployeeSalaireEntry, EmployeeSalaireSummaryRow } from '../../types';
import type {
  SalairesGlobalResponse,
  SalairesGlobalMonthsResponse,
  SalairesByMonthResponse,
} from '../../types';

export interface MyBonAuthorizations {
  unlimited: boolean;
  bon_plafond_autorisations: number | null;
  bon_client_bloque_autorisations: number | null;
  bon_prix_cout_autorisations: number | null;
  plafond_par_client: Record<string, number>;
}

export const employeesServerApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getEmployees: builder.query<Employee[], void>({
      query: () => ({ url: '/employees', method: 'GET' }),
      providesTags: ['Employee'],
    }),
    getEmployee: builder.query<Employee, number>({
      query: (id) => ({ url: `/employees/${id}`, method: 'GET' }),
      providesTags: (_r, _e, id) => [{ type: 'Employee', id }],
    }),
    getMyBonAuthorizations: builder.query<MyBonAuthorizations, void>({
      query: () => ({ url: '/employees/me/bon-authorizations', method: 'GET' }),
      providesTags: [{ type: 'Employee', id: 'ME_BON_AUTHORIZATIONS' }],
    }),
    grantClientPlafondAuthorizations: builder.mutation<
      { employee_id: number; client_id: number; remaining: number },
      { employeeId: number; client_id: number; quantity: number }
    >({
      query: ({ employeeId, ...body }) => ({
        url: `/employees/${employeeId}/plafond-authorizations`,
        method: 'POST',
        body,
      }),
      invalidatesTags: [{ type: 'Employee', id: 'ME_BON_AUTHORIZATIONS' }],
    }),
    /** quantity > 0 adds bons below the cost price; 0 withdraws what is left. */
    grantPriceAuthorizations: builder.mutation<{ employee_id: number; remaining: number }, { employeeId: number; quantity: number }>({
      query: ({ employeeId, quantity }) => ({
        url: `/employees/${employeeId}/price-authorizations`,
        method: 'POST',
        body: { quantity },
      }),
      invalidatesTags: (_result, error) => error ? [] : ['Employee'],
    }),
    createEmployee: builder.mutation<Employee, CreateEmployeeData & { created_by: number }>({
      query: (body) => ({ url: '/employees', method: 'POST', body }),
      invalidatesTags: ['Employee'],
    }),
    updateEmployee: builder.mutation<Employee, Partial<Employee> & { id: number; updated_by: number }>({
      query: ({ id, ...body }) => ({ url: `/employees/${id}`, method: 'PUT', body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Employee', id }, 'Employee'],
    }),
    deleteEmployee: builder.mutation<void, { id: number; updated_by: number }>({
      query: ({ id }) => ({ url: `/employees/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Employee'],
    }),
    // Salary: list entries for an employee (optional month param YYYY-MM)
    getEmployeeSalaireEntries: builder.query<EmployeeSalaireEntry[], { id: number; month?: string }>({
      query: ({ id, month }) => ({ url: `/employees/${id}/salaires${month ? `?month=${month}` : ''}`, method: 'GET' }),
      providesTags: (_r, _e, { id }) => [{ type: 'Employee', id }],
    }),
    // Salary: add entry for an employee
    addEmployeeSalaireEntry: builder.mutation<EmployeeSalaireEntry, { id: number; montant: number; note?: string; statut?: string; created_by: number }>({
      query: ({ id, ...body }) => ({ url: `/employees/${id}/salaires`, method: 'POST', body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Employee', id }],
    }),
    // Salary: update entry for an employee
    updateEmployeeSalaireEntry: builder.mutation<EmployeeSalaireEntry, { id: number; salaireId: number; montant?: number; note?: string; statut?: string; updated_by: number }>({
      query: ({ id, salaireId, ...body }) => ({ url: `/employees/${id}/salaires/${salaireId}`, method: 'PUT', body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Employee', id }],
    }),
    // Salary: delete entry for an employee
    deleteEmployeeSalaireEntry: builder.mutation<void, { id: number; salaireId: number }>({
      query: ({ id, salaireId }) => ({ url: `/employees/${id}/salaires/${salaireId}`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Employee', id }],
    }),
    // Salary: monthly summary for all employees
    getSalaireMonthlySummary: builder.query<EmployeeSalaireSummaryRow[], { month: string }>({
      query: ({ month }) => ({ url: `/salaires/summary?month=${month}`, method: 'GET' }),
      providesTags: ['Employee'],
    }),
    // Global salary overview (PDG): prorated due + paid per employee for a month
    getSalairesGlobal: builder.query<SalairesGlobalResponse, { month?: string }>({
      query: ({ month } = {}) => ({ url: `/salaires-global${month ? `?month=${month}` : ''}`, method: 'GET' }),
      providesTags: ['Employee'],
    }),
    // Global salary: month-by-month breakdown for one employee
    getSalairesGlobalMonths: builder.query<SalairesGlobalMonthsResponse, { id: number }>({
      query: ({ id }) => ({ url: `/salaires-global/${id}/months`, method: 'GET' }),
      providesTags: (_r, _e, { id }) => [{ type: 'Employee', id }],
    }),
    // Global salary: one row per month (all employees) with per-employee breakdown
    getSalairesByMonth: builder.query<SalairesByMonthResponse, void>({
      query: () => ({ url: `/salaires-global/by-month`, method: 'GET' }),
      providesTags: ['Employee'],
    }),
  }),
});

export const {
  useGetEmployeesQuery: useGetEmployeesQueryServer,
  useGetEmployeeQuery: useGetEmployeeQueryServer,
  useGetMyBonAuthorizationsQuery: useGetMyBonAuthorizationsQueryServer,
  useGrantClientPlafondAuthorizationsMutation,
  useGrantPriceAuthorizationsMutation,
  useCreateEmployeeMutation: useCreateEmployeeMutationServer,
  useUpdateEmployeeMutation: useUpdateEmployeeMutationServer,
  useDeleteEmployeeMutation: useDeleteEmployeeMutationServer,
  useGetEmployeeSalaireEntriesQuery: useGetEmployeeSalaireEntriesQueryServer,
  useAddEmployeeSalaireEntryMutation: useAddEmployeeSalaireEntryMutationServer,
  useUpdateEmployeeSalaireEntryMutation: useUpdateEmployeeSalaireEntryMutationServer,
  useDeleteEmployeeSalaireEntryMutation: useDeleteEmployeeSalaireEntryMutationServer,
  useGetSalaireMonthlySummaryQuery: useGetSalaireMonthlySummaryQueryServer,
  useGetSalairesGlobalQuery: useGetSalairesGlobalQueryServer,
  useGetSalairesGlobalMonthsQuery: useGetSalairesGlobalMonthsQueryServer,
  useGetSalairesByMonthQuery: useGetSalairesByMonthQueryServer,
} = employeesServerApi;
