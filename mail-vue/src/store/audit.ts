import { defineStore } from 'pinia'

export const useAuditStore = defineStore('audit', {
    state: () => ({
        searchParams: {
            userEmail: '',
            action: '',
            startDate: '',
            endDate: '',
        },
    }),
    actions: {
        setSearchParams(params: Partial<{userEmail: string; action: string; startDate: string; endDate: string}>) {
            this.searchParams = {
                ...this.searchParams,
                ...params,
            }
        },
    },
})
