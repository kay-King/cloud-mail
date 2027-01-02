import { roleConst } from '@entity-const'
import { defineStore } from "pinia";
import { loginUserInfo } from "@/request/my";
import type { UserInfoVo } from "@entity/vo/user";
export const useUserStore = defineStore("user", {
  state: () => ({
    user: null as UserInfoVo | null,
    refreshList: 0,
    // 启动时用户信息加载失败（网络抖动）：菜单按无权限降级显示，并提示用户刷新
    loadFailed: false,
  }),
  getters: {
    canSendEmail: (state) => {
      const keys = state.user?.permKeys ?? [];
      return (
        state.user?.role?.sendType !== roleConst.sendType.BAN &&
        (keys.includes("*") || keys.includes("email:send"))
      );
    },
  },
  actions: {
    refreshUserList() {
      loginUserInfo().then(() => this.refreshList++);
    },
    refreshUserInfo() {
      loginUserInfo().then((user) => {
        this.user = user;
      });
    },
  },
});
