import React, { useState } from 'react'
import type { Action, Probe, User } from '@/lib/accounts'

type UsersDialogType = 'add' | 'edit'
type Operations = {
  run: (action: Action, user: User) => void
  busy: boolean
  probes: Map<string, Probe>
}
type UsersContextType = Operations & {
  open: UsersDialogType | null
  setOpen: (str: UsersDialogType | null) => void
  currentRow: User | null
  setCurrentRow: React.Dispatch<React.SetStateAction<User | null>>
}

const UsersContext = React.createContext<UsersContextType | null>(null)

export function UsersProvider({ children, ...operations }: Operations & { children: React.ReactNode }) {
  const [open, setOpen] = useState<UsersDialogType | null>(null)
  const [currentRow, setCurrentRow] = useState<User | null>(null)

  return (
    <UsersContext value={{ open, setOpen, currentRow, setCurrentRow, ...operations }}>
      {children}
    </UsersContext>
  )
}

export const useUsers = () => {
  const usersContext = React.useContext(UsersContext)
  if (!usersContext) throw new Error('缺少账号上下文')
  return usersContext
}
