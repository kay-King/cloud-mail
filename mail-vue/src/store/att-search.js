import {defineStore} from 'pinia'
import {ref} from 'vue'

// 顶栏「搜索附件」与附件页之间的桥：顶栏提交时 seq+1，附件页 watch 后执行搜索
export const useAttSearchStore = defineStore('attSearch', () => {
    const keyword = ref('')
    const seq = ref(0)

    function submit(text) {
        keyword.value = text
        seq.value++
    }

    return {keyword, seq, submit}
})
