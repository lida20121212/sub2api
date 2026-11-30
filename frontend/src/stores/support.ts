import { defineStore } from 'pinia'
import { readonly, ref } from 'vue'
import { apiClient } from '@/api/client'

interface SupportContact {
  eligible: boolean
  contact_info: string
}

// This information is intentionally memory-only and never read from public
// settings, injected HTML, localStorage, or the user's mutable balance.
export const useSupportStore = defineStore('support', () => {
  const contactInfo = ref('')
  const eligible = ref(false)
  let session = ''
  let generation = 0

  function clear(): void {
    generation++
    session = ''
    eligible.value = false
    contactInfo.value = ''
  }

  async function refresh(token: string | null, userID: number | undefined): Promise<void> {
    if (!token || !userID) { clear(); return }
    const nextSession = `${userID}:${token}`
    if (session !== nextSession) {
      clear()
      session = nextSession
    }
    const request = ++generation
    try {
      const { data } = await apiClient.get<SupportContact>('/user/support-contact')
      if (request !== generation || session !== nextSession) return
      eligible.value = data.eligible === true
      contactInfo.value = eligible.value ? data.contact_info || '' : ''
    } catch {
      if (request === generation && session === nextSession) {
        eligible.value = false
        contactInfo.value = ''
      }
    }
  }

  return { contactInfo: readonly(contactInfo), eligible: readonly(eligible), refresh, clear }
})
