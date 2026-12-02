import { createContext, useContext } from 'react';

// au navi のログイン情報を日報の画面へ渡す橋渡し
// user：{ name, uid（fp_usersのID）, permission }、isAdmin：管理者パスワードでログイン中か
const AuthContext = createContext({ user: null, isAdmin: false });

export function AuthProvider({ user, isAdmin, onAdmin, children }) {
  // 日報の編集権限：ログインしている人なら誰でも（作った本人・KPIのディレクターに限らない）
  // 閲覧のみ・ログイン不可・申請中のアカウントは編集できない
  const canEditReport = () =>
    !!isAdmin || (!!user && !['readonly', 'disabled', 'pending'].includes(user.permission));
  return <AuthContext.Provider value={{ user, isAdmin, onAdmin, canEditReport }}>{children}</AuthContext.Provider>;
}
export function useAuth() { return useContext(AuthContext); }
