import {defineStore} from 'pinia'
import {reactive, ref} from 'vue'

// 顶栏「搜索附件」面板与附件页之间的桥：面板提交写 searchParams 并 seq+1，附件页 watch 后执行
export const useAttSearchStore = defineStore('attSearch', () => {
    const searchParams = reactive({
        text: '',
        type: 'filename',
        category: 'all',
        startDate: '',
        endDate: '',
    })
    const seq = ref(0)

    function setSearchParams(params: Partial<typeof searchParams>) {
        Object.assign(searchParams, params)
        seq.value++
    }

    return {searchParams, seq, setSearchParams}
})
