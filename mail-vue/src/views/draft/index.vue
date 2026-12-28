<template>
  <emailScroll ref="scroll"
               :allow-star="false"
               :getEmailList="getEmailList"
               :emailDelete="emailDelete"
               @jump="jumpContent"
               actionLeft="6px"
               :show-account-icon="false"
               :show-first-loading="false"
               :showStar="false"
               @delete-draft="deleteDraft"
               :type="'draft'"
               :search-params="search.searchParams"
  >
    <template #name="props">
      <span v-if="props.email.receiveEmail?.length" class="send-email" v-html="props.email.recipientEmailHtml"></span>
      <span v-else class="send-email">({{ $t('noRecipient') }})</span>
    </template>
    <template #subject="props">
      <span v-if="props.email.subject" v-html="props.email.subjectHtml"></span>
      <span v-else>({{ $t('noSubject') }})</span>
    </template>
  </emailScroll>
</template>

<script setup>
import emailScroll from "@/components/email-scroll/index.vue"
import {emailDelete} from "@/request/email.js";
import {defineOptions, ref, watch, toRaw} from "vue";
import {useUiStore} from "@/store/ui.js";
import {userDraftStore} from "@/store/draft.js";
import {useEmailStore} from "@/store/email.js";
import db from "@/db/db.js"

defineOptions({
  name: 'draft'
})

const draftStore = userDraftStore();
const uiStore = useUiStore();
const search = useEmailStore().mailboxSearch('draft')
const scroll = ref({})

watch(() => draftStore.setDraft, async () => {

  const draft = toRaw(draftStore.setDraft)
  const draftId = draft.draftId
  const attachments = toRaw(draftStore.setDraft.attachments)

  delete draft.draftId
  delete draft.attachments

  if (!draft.content && !draft.subject && !(draft.receiveEmail.length > 0)) {
    await db.value.draft.delete(draftId);
    await db.value.att.delete(draftId);
    draftStore.refreshList++
    return;
  }

  await db.value.draft.update(draftId, draft);
  await db.value.att.update(draftId, {attachments: attachments});
  draftStore.refreshList++
}, {
  deep: true
})

watch([() => draftStore.refreshList, () => search.searchParams], async () => {
  const {list} = await getEmailList();
    scroll.value.emailList.length = 0
    scroll.value.handleList(list);
    scroll.value.emailList.push(...list)
}, {deep: true})

// 草稿在本地 IndexedDB，搜索也在本地过滤（上游 dfe9d91）
async function getEmailList() {
  const {type, text, startDate, endDate} = search.searchParams
  const keyword = text.trim().toLowerCase()
  const drafts = db.value.draft
  let query
  if (startDate && endDate) query = drafts.where('createTime').between(startDate, endDate, true, true)
  else if (startDate) query = drafts.where('createTime').aboveOrEqual(startDate)
  else if (endDate) query = drafts.where('createTime').belowOrEqual(endDate)
  else query = drafts.orderBy('createTime')
  if (keyword) {
    const matches = value => String(value ?? '').toLowerCase().includes(keyword)
    query = query.filter(draft => {
      switch (type) {
        case 'sender': return matches(draft.name)
        case 'senderAddress': return matches(draft.sendEmail)
        case 'recipientAddress': return draft.receiveEmail?.some(matches) ?? false
        case 'content': {
          if (draft.text || !draft.content) return matches(draft.text)
          const template = document.createElement('template')
          template.innerHTML = draft.content
          return matches(template.content.textContent)
        }
        default: return matches(draft.subject)
      }
    })
  }
  const list = await query.reverse().toArray()
  return {list, total: list.length}
}

async function deleteDraft(draftIds) {
  await db.value.draft.bulkDelete(draftIds);
  draftStore.refreshList++
}

async function jumpContent(email) {
  const att = await db.value.att.get(email.draftId)
  email.attachments = att.attachments
  uiStore.writerRef.openDraft(email);
}

</script>
<style>
.send-email {
  font-weight: normal;
}
</style>
