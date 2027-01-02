<template>
  <div class="email-container" ref="containerRef" :class="{ 'three-pane': threePane }" :style="threePane ? { '--list-w': listWidth + 'px' } : null">
    <div class="list-col">
    <div class="header-actions">
      <!-- 全选框一直显示（触屏与电脑端一样）：点它就能全选，不用先长按进选择模式；
           触屏端 CSS 已按勾选框常驻调过（16px 左移 + header-left 19px），图标对齐不动 -->
      <el-checkbox
          v-model="checkAll"
          :indeterminate="isIndeterminate"
          :disabled="!visibleEmails.length || loading"
          @change="handleCheckAllChange"
      >
      </el-checkbox>
      <!-- 触屏端左内边距 19px：配合勾选框的 16px 左移，第一个图标左缘对准下面邮件行
           的内容列起头（头像左距 15 + 头像 40 + 右间距 16 = 71）；电脑端仍用各视图传的 actionLeft -->
      <div ref="headerLeftRef" class="header-left" :style="{ paddingLeft: uiStore.finePointer ? actionLeft : '19px' }">

        <!-- 顶栏按钮都带文字（电脑端与手机端一样），一眼看得出是干什么的；
             批量操作顺序：刷新、标记为、删除、[各视图专属按钮]、导出（标记为在删除
             左边：收的顺序是从右往左，标记为常用、要比删除晚收，用户 2026-11-21 定）；
             标记为下拉收进标已读/标未读/星标/取消星标/标为垃圾，没任何可标记的视图不显示；
             窄了放不下一行就从右往左依次收进 ⋮ 菜单（收的顺序：导出 → 专属按钮 →
             删除 → 标记为，刷新永远不收），窗口变宽再自动放出来；量的是这一行实际
             渲染宽度，不是窗口宽度，三栏窄列、电脑窄窗口、手机宽字体都按实测走
             （用户 2026-11-21 定的规矩，见下面 tucked/updateTuck）；
             未勾选时按钮不置灰、都可点，点了提示「未选中邮件」（用户 2026-11-21 要求） -->
        <button class="toolbar-btn" @click="refresh">
          <Icon icon="fluent:arrow-clockwise-20-regular" width="16" height="16"/>
          <span>{{ $t('refresh') }}</span>
        </button>
        <el-dropdown v-if="hasMarkActions && !tucked.mark" trigger="click" placement="bottom-start">
          <button class="toolbar-btn">
            <Icon icon="fluent:tag-20-regular" width="16" height="16"/>
            <span>{{ $t('markAs') }}</span>
            <Icon icon="fluent:chevron-down-16-regular" width="14" height="14"/>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-if="showUnread && props.emailRead" @click="handleRead">
                <div class="right-dropdown-item">
                  <Icon icon="fluent:mail-read-20-regular" width="20" height="20"/>
                  <span>{{ $t('markAsRead') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="showUnread && props.emailUnread" @click="handleUnread">
                <div class="right-dropdown-item">
                  <Icon icon="fluent:mail-unread-20-regular" width="20" height="20"/>
                  <span>{{ $t('markAsUnread') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="props.starAdd && props.allowStar" @click="handleStarSelected">
                <div class="right-dropdown-item">
                  <Icon icon="fluent:star-20-regular" width="20" height="20"/>
                  <span>{{ $t('starSelected') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="props.starCancel" @click="handleUnstarSelected">
                <div class="right-dropdown-item">
                  <Icon icon="fluent:star-off-20-regular" width="20" height="20"/>
                  <span>{{ $t('unstarSelected') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="props.emailSpam" v-perm="'email:delete'" @click="handleSpamSelected">
                <div class="right-dropdown-item">
                  <Icon icon="hugeicons:mail-block-01" class="icon-huge icon-spam-badge" width="20" height="20"/>
                  <!-- 下拉按钮本身已是「标记为」，这里只说目标「垃圾邮件」，不重复写「标记为垃圾」 -->
                  <span>{{ $t('spam') }}</span>
                </div>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <!-- 「移动到」下拉：列出当前账号的文件夹 + 收件箱（收件箱里不用移回收件箱，
             当前文件夹不列出来）；批量移动勾选的邮件，没勾选提示「未选中邮件」 -->
        <el-dropdown v-if="props.emailMove && !tucked.move" trigger="click" placement="bottom-start">
          <button class="toolbar-btn">
            <Icon icon="fluent:folder-arrow-right-20-regular" width="16" height="16"/>
            <span>{{ props.type === 'trash' ? $t('restoreTo') : $t('moveTo') }}</span>
            <Icon icon="fluent:chevron-down-16-regular" width="14" height="14"/>
          </button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="f in moveTargets" :key="f.folderId" @click="handleMoveSelected(f.folderId)">
                <div class="right-dropdown-item">
                  <Icon icon="fluent:folder-20-regular" width="20" height="20"/>
                  <span>{{ f.name }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="showMoveToInbox" @click="handleMoveSelected(0)">
                <div class="right-dropdown-item">
                  <Icon icon="fluent:mail-inbox-20-regular" width="20" height="20"/>
                  <span>{{ $t('inbox') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="props.type !== 'trash' && hasPerm('folder:add')" divided @click="createFolderForSelected">
                <div class="right-dropdown-item">
                  <Icon icon="ion:add-outline" width="20" height="20"/>
                  <span>{{ $t('newFolder') }}</span>
                </div>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <!-- 删除按钮电脑手机都有（2026-11-21 用户指出手机端缺了它）：原来只在电脑端显示，
             触屏 ⋮ 菜单里的删除又已拿掉，手机上批量删除只能左滑单封删 -->
        <button v-if="!tucked.delete && canDelete" class="toolbar-btn"
                @click="handleDelete">
          <Icon icon="hugeicons:delete-02" width="16" height="16"/>
          <span>{{ props.type === 'trash' ? $t('deleteForever') : $t('delete') }}</span>
        </button>
        <template v-if="!tucked.slot"><slot name="first"></slot></template>
        <button class="toolbar-btn" v-if="uiStore.finePointer && props.type !== 'draft' && props.type !== 'spam' && props.type !== 'trash' && !tucked.export"
                @click="handleExport">
          <Icon icon="fluent:arrow-download-20-regular" width="16" height="16"/>
          <span>{{ $t('export') }}</span>
        </button>
        <!-- ⋮ 更多菜单：放不下顶栏的按钮从右往左依次收进来（见 tucked/updateTuck），
             菜单顺序：专属按钮、标记为各操作、删除、导出（导出最少用，放最后）；
             触屏上导出本来就在菜单里（顶栏没它的位置）；菜单里没任何项时 ⋮ 不显示；
             未勾选时点开菜单、点具体操作时提示「未选中邮件」；
             bottom-start：⋮ 在顶栏左侧，菜单左缘对齐触发器，不会超出屏幕左缘 -->
        <el-dropdown v-if="showMoreMenu" trigger="click" placement="bottom-start">
          <Icon class="icon" icon="fluent:more-vertical-20-regular" width="20" height="20" />
          <template #dropdown>
            <el-dropdown-menu>
              <!-- 各视图专属按钮收进来时的菜单项（父视图的 #overflow 插槽，顶栏按钮被收时显示） -->
              <template v-if="tucked.slot"><slot name="overflow"></slot></template>
              <!-- 「标记为」被收进来时，它的 5 个操作直接平铺成菜单项（下拉套下拉点起来别扭） -->
              <el-dropdown-item v-if="tucked.mark && showUnread && props.emailRead" @click="handleRead">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="fluent:mail-read-20-regular" width="16" height="16"/>
                  <span>{{ $t('markAsRead') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="tucked.mark && showUnread && props.emailUnread" @click="handleUnread">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="fluent:mail-unread-20-regular" width="16" height="16"/>
                  <span>{{ $t('markAsUnread') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="tucked.mark && props.starAdd && props.allowStar" @click="handleStarSelected">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="fluent:star-20-regular" width="16" height="16"/>
                  <span>{{ $t('starSelected') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="tucked.mark && props.starCancel" @click="handleUnstarSelected">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="fluent:star-off-20-regular" width="16" height="16"/>
                  <span>{{ $t('unstarSelected') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="tucked.mark && props.emailSpam" v-perm="'email:delete'" @click="handleSpamSelected">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="hugeicons:mail-block-01" class="icon-huge icon-spam-badge" width="16" height="16"/>
                  <span>{{ $t('spam') }}</span>
                </div>
              </el-dropdown-item>
              <!-- 「移动到」被收进来时平铺成菜单项，文案带「移至」才看得出是移动操作 -->
              <template v-if="tucked.move && props.emailMove">
                <el-dropdown-item v-for="f in moveTargets" :key="'move-' + f.folderId" @click="handleMoveSelected(f.folderId)">
                  <div class="right-dropdown-item more-menu-item">
                    <Icon icon="fluent:folder-20-regular" width="16" height="16"/>
                    <span>{{ props.type === 'trash' ? $t('restoreToFolder', { name: f.name }) : $t('moveToFolder', { name: f.name }) }}</span>
                  </div>
                </el-dropdown-item>
                <el-dropdown-item v-if="showMoveToInbox" @click="handleMoveSelected(0)">
                  <div class="right-dropdown-item more-menu-item">
                    <Icon icon="fluent:mail-inbox-20-regular" width="16" height="16"/>
                    <span>{{ props.type === 'trash' ? $t('restoreToInbox') : $t('moveToInbox') }}</span>
                  </div>
                </el-dropdown-item>
                <el-dropdown-item v-if="props.type !== 'trash' && hasPerm('folder:add')" @click="createFolderForSelected">
                  <div class="right-dropdown-item more-menu-item">
                    <Icon icon="ion:add-outline" width="16" height="16"/>
                    <span>{{ $t('newFolder') }}</span>
                  </div>
                </el-dropdown-item>
              </template>
              <el-dropdown-item v-if="tucked.delete && canDelete" @click="handleDelete">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="hugeicons:delete-02" width="16" height="16"/>
                  <span>{{ props.type === 'trash' ? $t('deleteForever') : $t('delete') }}</span>
                </div>
              </el-dropdown-item>
              <el-dropdown-item v-if="showExportItem" @click="handleExport">
                <div class="right-dropdown-item more-menu-item">
                  <Icon icon="fluent:arrow-download-20-regular" width="16" height="16" />
                  <span>{{ $t('exportMail') }}</span>
                </div>
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>

      <div class="header-right">
        <span v-if="props.type === 'trash' && !firstLoad && trashCleanDays > 0" class="trash-cleanup-hint" :class="{ 'has-selection': checkedEmailCount }">
          {{ t('trashCleanupHint', { days: trashCleanDays }, trashCleanDays) }}
        </span>
        <span class="email-count" v-if="displayTotal">{{ checkedEmailCount > 0 ? $t('emailSelectedCount', {count: checkedEmailCount}) : $t('emailCount', {total: displayTotal}) }}</span>
        <!-- 三栏下两个切换按钮移到阅读栏右上角（见 .reading-pane-toggles），这里只留计数 -->
        <el-tooltip v-if="uiStore.canThreePane && props.type !== 'draft' && !threePane" effect="dark" :hide-after="0" :content="$t('switchToReadingPane')">
          <Icon class="more-icon icon" width="18" height="18"
                icon="fluent:panel-right-20-regular"
                @click="toggleReadingPane"/>
        </el-tooltip>
        <el-tooltip v-if="showAccountIcon && !threePane" effect="dark" :hide-after="0" :content="$t('toggleAccountPanel')">
          <Icon class="more-icon icon" width="16" height="16" icon="akar-icons:dot-grid-fill"
                @click="changeAccountShow"/>
        </el-tooltip>
      </div>
    </div>

    <div ref="scroll" class="scroll">
      <UseVirtualList height="100%" ref="scrollbarRef"
                        @scroll="onScroll"
                        :list="list"
                        :options="{ itemHeight: itemHeight, overscan: 15 }"
                        class="virtual"
                        style="height: 100%"
                        v-if="!loading && visibleEmails.length > 0"
                        :key="keyCount"
        >
          <template #default="{ data: item, index }" >
            <!-- 滑动手势外壳：背景层（删除/标已读）在行后面，行平移时露出来；虚拟列表每项外层已有固定高 + overflow hidden，这里只补相对定位 -->
            <div class="email-row-wrap" v-if="!item.expand" :key="item.emailId"
                 :class="{ 'row-restored': restoredEmailIds.has(item.emailId) }"
                 :style="restoredEmailIds.has(item.emailId) ? { '--restore-h': itemHeight + 'px' } : null">
              <div class="swipe-bg swipe-bg-delete" v-if="swipeState.emailId === item.emailId && swipeState.offset < 0">
                <Icon class="icon-huge" icon="hugeicons:delete-02" width="22" height="22" />
              </div>
              <div class="swipe-bg swipe-bg-read" v-if="swipeState.emailId === item.emailId && swipeState.offset > 0">
                <Icon :icon="isUnreadRow(item) ? 'fluent:mail-read-20-regular' : 'fluent:mail-unread-20-regular'" width="22" height="22" />
              </div>
            <div :class="['email-row', props.type, { 'right-checked': item.rightChecked, 'pressing': item.pressing, 'selected': threePane && item.emailId === emailStore.contentData.email?.emailId, 'swiping': swipeState.dragging && swipeState.emailId === item.emailId }]"
                 :data-checked="item.checked"
                 :style="swipeStyle(item)"
                 @pointerenter="schedulePrefetch($event, item.emailId)"
                 @pointerleave="cancelPrefetch"
                 @pointerdown="cancelPrefetch"
                 @click="jumpDetails(item)"
                 @contextmenu="handleContextmenu($event, item)"
                 @touchstart="onRowTouchStart($event, item)"
                 @touchmove="onRowTouchMove"
                 @touchend="onRowTouchEnd"
                 @touchcancel="onRowTouchCancel"
            >
              <!-- 粗指针设备（触屏，窄屏/宽屏都一样）：头像与复选框共用一个位置，默认显示头像，长按进入选择模式后显示复选框 -->
              <div v-if="!uiStore.finePointer" class="avatar-slot">
                <!-- 选择模式下已勾选的行：头像位置显示浅蓝底圆圈 + 蓝色对勾；未勾选的行仍显示头像 -->
                <div v-if="selectMode && item.checked" class="sender-avatar avatar-checked">
                  <Icon icon="fluent:checkmark-20-regular" width="22" height="22" />
                </div>
                <div v-else class="sender-avatar" :class="{ 'brand-avatar': showBrandImg(item) }" :style="showBrandImg(item) ? {} : { background: item.avatarColor }">
                  <img v-if="item.avatarBrand && !item.brandFailed" :src="'/brand/' + item.avatarBrand + '.svg'" @load="item.brandLoaded = true" @error="item.brandFailed = true" :alt="item.avatarLetter" v-show="item.brandLoaded">
                  <img v-else-if="item.avatarBrandDomain && !item.brandFailed" :src="'/api/brand-icon?domain=' + item.avatarBrandDomain" @load="item.brandLoaded = true" @error="item.brandFailed = true" :alt="item.avatarLetter" v-show="item.brandLoaded">
                  <template v-else>{{ item.avatarLetter }}</template>
                  <!-- 品牌 logo 还没到之前先显示首字母占位（白底上用头像色字母），不再是空白白圈；图片一到就藏掉 -->
                  <span v-if="showBrandImg(item) && !item.brandLoaded" :style="{ color: item.avatarColor }">{{ item.avatarLetter }}</span>
                </div>
              </div>
              <el-checkbox v-if="uiStore.finePointer" :class=" props.type === 'all-email' ? 'all-email-checkbox' : 'checkbox'"
                           v-model="item.checked"
                           :disabled="!item.checked && isSelectMax"
                           @click.stop></el-checkbox>
              <el-tooltip effect="dark" :hide-after="0" :content="item.isStar ? $t('unstar') : $t('starIt')">
                <div @click.stop="starChange(item)" class="pc-star" v-if="showStar">
                  <Icon v-if="item.isStar === emailConst.isStar.YES" icon="fluent-color:star-16" width="20" height="20"/>
                  <Icon v-else icon="fluent:star-20-regular" width="18" height="18"/>
                </div>
              </el-tooltip>
              <div v-if="!showStar"></div>
              <div class="title" :class="accountShow ? 'title-column' : 'title-column'">

                <div class="email-sender" :style=" (showStatus ? 'gap: 5px;' : '') + (isUnreadRow(item) ? 'font-weight: bold' : '')">
                  <div class="email-status" v-if="showStatus">
                    <el-tooltip v-if="item.statusIcon" effect="dark" :hide-after="0" :content="item.statusIcon.content">
                      <span class="status-tag" :style="`color: ${item.statusIcon.color}; background: ${item.statusIcon.bg}`">{{ item.statusIcon.label }}</span>
                    </el-tooltip>
                  </div>
                  <div v-else></div>
                  <span class="name">
                    <span>
                      <div class="unread" v-if="isMobile && isUnreadRow(item)"/>
                      <slot name="name" :email="item"><span v-html="item.nameHtml"></span></slot>
                    </span>
                    <span>
                      <Icon v-if="item.isStar === emailConst.isStar.YES" icon="fluent-color:star-16" width="18" height="18"/>
                    </span>
                  </span>
                  <span class="phone-time">{{ item.formatCreateTime }}</span>
                </div>
                <div>
                  <div class="email-text">
                    <span class="email-subject" :style="isUnreadRow(item) ? 'font-weight: bold' : ''">
                      <div class="unread" v-if="!isMobile && isUnreadRow(item)"/>
                      <span v-if="item.code" class="code-tag" @click.stop="copyCode(item.code)">[{{ t('codeLabel') }}{{ item.code }}]</span>
                      <span class="subject-text">
                        <slot name="subject" :email="item" >
                          <span v-html="item.subjectHtml"></span>
                        </slot>
                      </span>
                      <el-tooltip effect="dark" :hide-after="0" :content="$t('hasAttachmentTip')">
                        <Icon v-if="item.hasAttachment" icon="fluent:attach-20-regular" width="16" height="16" class="attachment-icon"/>
                      </el-tooltip>
                      <el-tooltip effect="dark" :hide-after="0" :content="$t('hasImageTip')">
                        <Icon v-if="item.hasInlineImage" icon="fluent:image-20-regular" width="16" height="16" class="attachment-icon"/>
                      </el-tooltip>
                      <el-tooltip effect="dark" :hide-after="0" :content="$t('pairCountTip', {count: item.pairCount})">
                        <Icon v-if="item.pairCount > 1" icon="fluent:mail-copy-20-regular" width="16" height="16" class="attachment-icon pair-icon" @click.stop="openPairs(item)"/>
                      </el-tooltip>
                    </span>
                    <span class="email-content" v-html="item.listHtml"></span>
                  </div>
                  <div class="user-info" v-if="showUserInfo">
                    <div class="user">
                      <span class="addr-label">{{ $t('sender') }}</span>
                      <span v-html="item.senderEmailHtml"></span>
                    </div>
                    <div class="account">
                      <span class="addr-label">{{ $t('recipient') }}</span>
                      <span v-html="item.recipientEmailHtml"></span>
                    </div>
                  </div>
                </div>
              </div>
              <div class="email-right" :style="showUserInfo ? 'align-self: start;':''">
                <span class="email-time" :style="isUnreadRow(item) ? 'font-weight: bold' : ''">{{ item.formatCreateTime }}</span>
              </div>
            </div>
            </div>
            <skeletonBlock v-else-if="item.expand === 'loading'"
                           :rows="1"
                           :fine-pointer="uiStore.finePointer"
                           :showStar="showStar"
                           :accountShow="accountShow"
                           :showStatus="showStatus"
                           :showUserInfo="showUserInfo"
                           :type="type"/>
            <div class="noLoading" v-else-if="item.expand === 'noMoreData'">
              <div>{{ $t('noMoreData') }}</div>
            </div>
          </template>
        </UseVirtualList>
      <skeletonBlock v-if="firstLoad && showFirstLoading"
                       :rows="20"
                       :fine-pointer="uiStore.finePointer"
                       :showStar="showStar"
                       :accountShow="accountShow"
                       :showStatus="showStatus"
                       :showUserInfo="showUserInfo"
                       :type="type"/>
      <skeletonBlock v-if="loading"
                       :rows="skeletonRows"
                       :fine-pointer="uiStore.finePointer"
                       :showStar="showStar"
                       :accountShow="accountShow"
                       :showStatus="showStatus"
                       :showUserInfo="showUserInfo"
                       :type="type"/>
      <div class="empty" v-if="noLoading && visibleEmails.length === 0 && !loading">
        <el-empty :image-size="isMobile ? 120 : undefined" :description="$t('noMessagesFound')"/>
      </div>
    </div>
    </div>
    <!-- 三栏阅读：列表右边直接看正文；只在邮件列表路由下渲染，离开列表路由时卸载，避免与整页详情重复挂载 -->
    <div class="reading-pane" v-if="threePane && isListRoute">
      <div class="pane-divider" :class="{dragging: dividerDragging}" @pointerdown="startDividerDrag"></div>
      <!-- 三栏下两个切换按钮放阅读栏右上角（跟列表模式下位于窗口右上角一致）；
           绝对定位叠在正文工具栏行里（那行右侧是空的），没选中邮件时也还在 -->
      <div class="reading-pane-toggles">
        <el-tooltip v-if="uiStore.canThreePane && props.type !== 'draft'" effect="dark" :hide-after="0" :content="$t('switchToListMode')">
          <Icon class="icon" width="18" height="18" icon="fluent:list-20-regular"
                @click="toggleReadingPane"/>
        </el-tooltip>
        <el-tooltip v-if="showAccountIcon" effect="dark" :hide-after="0" :content="$t('toggleAccountPanel')">
          <Icon class="icon" width="16" height="16" icon="akar-icons:dot-grid-fill"
                @click="changeAccountShow"/>
        </el-tooltip>
      </div>
      <ContentView v-if="emailStore.contentData.email?.emailId" pane />
      <div v-else class="reading-empty">
        <Icon icon="fluent:mail-20-regular" width="48" height="48" />
        <span>{{ $t('selectMailToView') }}</span>
      </div>
    </div>
    <el-dropdown
        ref="dropdownRef"
        @visible-change="visibleChange"
        :virtual-ref="triggerRef"
        :show-arrow="false"
        :popper-options="{
      modifiers: [{ name: 'offset', options: { offset: [0, 0] } }],
    }"
        virtual-triggering
        trigger="contextmenu"
        placement="bottom-start"
    >
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item v-if="rightClickEmail.code" @click="copyCode(rightClickEmail.code)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent-color:clipboard-24" width="20" height="20" />
                <span>{{t('copyCode')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','star','spam','folder'].includes(props.type) && rightClickEmail.type === 0 && rightClickEmail.unread === emailConst.unread.UNREAD" @click="emailRead(rightClickEmail.emailId)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-read-20-regular" width="20" height="20" />
                <span>{{t('markAsRead')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','star','spam','folder'].includes(props.type) && rightClickEmail.type === 0 && rightClickEmail.unread === emailConst.unread.READ" @click="emailUnread(rightClickEmail.emailId)" >
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-unread-20-regular" width="20" height="20" />
                <span>{{t('markAsUnread')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','star','folder'].includes(props.type) && rightClickEmail.type === 0" @click="openReply(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:arrow-reply-20-regular" width="20" height="20"  />
                <span>{{t('reply')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','send', 'star', 'folder'].includes(props.type)" @click="openForward(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:arrow-forward-20-regular" width="20" height="20"  />
                <span>{{t('forward')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','send', 'star', 'folder'].includes(props.type)" @click="starChange(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon :icon="rightClickEmail.isStar ? 'fluent:star-20-filled' : 'fluent:star-20-regular'" width="20" height="20"/>
                <span>{{t(rightClickEmail.isStar ? 'unstar' : 'star')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="['email','folder'].includes(props.type) && rightClickEmail.type === 0" @click="rightSpam(rightClickEmail.emailId)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="hugeicons:mail-block-01" class="icon-huge icon-spam-badge" width="20" height="20" />
                <span>{{t('markSpam')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <!-- 右键「移动到」：只对收到的邮件显示，文件夹名带「移至」，当前文件夹不列 -->
          <template v-if="props.emailMove && rightClickEmail.type === 0 && rightClickEmail.accountId === accountStore.currentAccountId">
            <el-dropdown-item v-for="f in moveTargets" :key="'ctx-' + f.folderId" @click="rightMove(f.folderId)">
              <template #default>
                <div class="right-dropdown-item">
                  <Icon icon="fluent:folder-20-regular" width="20" height="20" />
                  <span>{{ props.type === 'trash' ? t('restoreToFolder', { name: f.name }) : t('moveToFolder', { name: f.name }) }}</span>
                </div>
              </template>
            </el-dropdown-item>
            <el-dropdown-item v-if="showMoveToInbox" @click="rightMove(0)">
              <template #default>
                <div class="right-dropdown-item">
                  <Icon icon="fluent:mail-inbox-20-regular" width="20" height="20"/>
                  <span>{{ props.type === 'trash' ? t('restoreToInbox') : t('moveToInbox') }}</span>
                </div>
              </template>
            </el-dropdown-item>
            <el-dropdown-item v-if="props.type !== 'trash' && hasPerm('folder:add')" @click="createFolderForRight">
              <template #default>
                <div class="right-dropdown-item">
                  <Icon icon="ion:add-outline" width="20" height="20"/>
                  <span>{{ t('newFolder') }}</span>
                </div>
              </template>
            </el-dropdown-item>
          </template>
          <el-dropdown-item v-if="rightClickEmail.type === 0" @click="addSenderToContacts(rightClickEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:person-add-20-regular" width="20" height="20" />
                <span>{{t('addToContacts')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email'" @click="handleSearch('user', rightClickEmail.userEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:person-20-regular" width="20" height="20" />
                <span>{{t('searchUser')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email' " @click="handleSearch('account', rightClickEmail.type === 0 ? rightClickEmail.toEmail : rightClickEmail.sendEmail)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:mail-20-regular" width="20" height="20" />
                <span>{{t('searchEmail')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email'" :disabled="!rightClickEmail.subject?.trim()"
                            @click="handleSearch('subject', rightClickEmail.subject)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:text-20-regular" width="20" height="20" />
                <span>{{t('searchSubject')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'all-email' " @click="handleSearch('name', rightClickEmail.name)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:mention-20-regular" width="20" height="20" />
                <span>{{t('searchSender')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'trash'" @click="rightRestore(rightClickEmail.emailId)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:arrow-undo-20-regular" width="20" height="20" />
                <span>{{t('restore')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type === 'spam'" @click="rightRestore(rightClickEmail.emailId)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:arrow-undo-20-regular" width="20" height="20" />
                <span>{{t('notSpam')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="props.type !== 'draft' && props.type !== 'trash'" @click="rightExport(rightClickEmail.emailId)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon icon="fluent:arrow-download-20-regular" width="20" height="20" />
                <span>{{t('exportMail')}}</span>
              </div>
            </template>
          </el-dropdown-item>
          <el-dropdown-item v-if="canDelete" @click="rightDelete(rightClickEmail.emailId)">
            <template #default>
              <div class="right-dropdown-item">
                <Icon class="icon-huge" icon="hugeicons:delete-02" width="20" height="20" />
                <span>{{props.type === 'trash' ? t('deleteForever') : t('delete')}}</span>
              </div>
            </template>
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
    <el-dialog v-model="pairsVisible" :title="$t('pairListTitle')" width="min(480px, 92vw)" append-to-body>
      <div v-loading="pairsLoading" class="pair-list">
        <div v-for="row in pairRows" :key="row.emailId" class="pair-row" @click="openPair(row)">
          <Icon :icon="row.type === 1 ? 'fluent:send-20-regular' : 'fluent:mail-inbox-20-regular'" width="18" height="18"/>
          <div class="pair-main">
            <div class="pair-account">{{ row.accountEmail || row.toEmail }}</div>
            <div class="pair-meta">{{ row.type === 1 ? $t('sentCopy') : $t('receivedCopy') }}<template v-if="row.isDel === 2"> · {{ $t('inTrash') }}</template><template v-if="row.isSpam"> · {{ $t('inSpam') }}</template></div>
          </div>
        </div>
      </div>
    </el-dialog>
    <delete-notify-dialog v-model="notifyDialog.visible" :message="notifyDialog.message"
                          :show-notify="notifyDialog.showNotify" :has-pair="notifyDialog.hasPair"
                          @confirm="onNotifyDialogConfirm"/>
    <!-- 左滑/右滑后的撤销提示条（Gmail 式 snackbar）：动作已立即执行，5 秒内可点撤销反向操作；
         只保留最新一次操作，再滑一封就替换掉上一次；放根节点末尾，不进虚拟列表、不被裁掉 -->
    <transition name="undo-toast">
      <div v-if="undoToast.visible" class="undo-toast">
        <Icon icon="fluent:checkmark-20-regular" width="20" height="20" class="undo-toast-icon" />
        <span class="undo-toast-text">{{ undoToast.text }}</span>
        <button class="undo-toast-btn" @click="handleUndoToast">{{ $t('undo') }}</button>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { emailConst, timeSortConst, settingConst } from '@entity-const'
import type { DropdownInstance } from 'element-plus'
import type {EmailPage, EmailRow, LatestEmail, ReadFlag, SearchParams} from '@/types/email'
import type {ComponentPublicInstance, PropType} from 'vue'
import {Icon} from "@iconify/vue";
import skeletonBlock from "@/components/email-scroll/skeleton/index.vue"
import deleteNotifyDialog from "@/components/delete-notify-dialog/index.vue"
import {computed, onActivated, onDeactivated, reactive, ref, watch, nextTick, onMounted, onUnmounted, useSlots } from "vue";
import {useEmailStore} from "@/store/email";
import {useMailDetail} from '@/composables/useMailDetail'
import {emailExport, downloadExport, emailRestore, emailPairs} from "@/request/email";
import {contactAdd, contactSuggest} from "@/request/contact";
import {avatarLetter} from "@/utils/avatar";
import {useUserStore} from "@/store/user";
import {useUiStore} from "@/store/ui";
import {useSettingStore} from "@/store/setting";
import {recipientNames} from "@/utils/mail-recipients";
import {useSidebarStore} from "@/store/sidebar";
import {useFolderStore} from "@/store/folder";
import {useAccountStore} from "@/store/account";
import {useRoute} from "vue-router";
import ContentView from "@/views/content/index.vue";
import {sleep} from "@/utils/time-utils"
import {fromNow} from "@/utils/day";
import {isAdminDelNotifyEnabled} from "@/utils/admin-notify";
import {useI18n} from "vue-i18n";
import {hasPerm} from '@/perm/perm'
import { UseVirtualList } from '@vueuse/components'
import { useEventListener, useScroll } from '@vueuse/core'

const props = defineProps({
  getEmailList: {type: Function as PropType<(id: number, size: number, date?: string) => Promise<EmailPage>>, required: true},
  emailDelete: {type: Function as PropType<(ids: number[], opts?: {notify: boolean; reason: string; pair: boolean; withEmail: number}) => Promise<unknown>>, required: true},
  emailRestore: Function as PropType<(ids: number[]) => Promise<unknown>>,
  emailSpam: Function as PropType<(ids: number[]) => Promise<unknown>>,
  emailMove: Function as PropType<(ids: number[], folderId: number) => Promise<unknown>>,
  emailRead: Function as PropType<(ids: number[]) => Promise<unknown>>,
  emailUnread: Function as PropType<(ids: number[]) => Promise<unknown>>,
  starAdd: Function as PropType<(id: number) => Promise<unknown>>,
  starCancel: Function as PropType<(id: number) => Promise<unknown>>,
  cancelSuccess: Function as PropType<(email: EmailRow) => void>,
  starSuccess: Function as PropType<(email: EmailRow) => void>,
  actionLeft: {
    type: String,
    default: '0'
  },
  timeSort: {
    type: Number,
    default: timeSortConst.DESC,
  },
  showStatus: {
    type: Boolean,
    default: false
  },
  showAccountIcon: {
    type: Boolean,
    default: true,
  },
  customAccountToggle: {
    type: Boolean,
    default: false,
  },
  showUserInfo: {
    type: Boolean,
    default: false
  },
  showStar: {
    type: Boolean,
    default: true
  },
  allowStar: {
    type: Boolean,
    default: true
  },
  type: {
    type: String,
    default: 'email'
  },
  currentFolderId: {
    type: Number,
    default: 0
  },
  showFirstLoading: {
    type: Boolean,
    default: true
  },
  showUnread: {
    type: Boolean,
    default: false
  },
  // 当前列表的搜索条件 {text, type}：只高亮被搜的那个字段（上游 dfe9d91）
  searchParams: {
    type: Object as PropType<SearchParams>,
    default: () => ({})
  }
})

const emit = defineEmits(['jump', 'refresh-before', 'refresh-success', 'delete-draft', 'right-search', 'account-toggle'])

const {t} = useI18n()
const settingStore = useSettingStore()
// 回收站保留天数打包在 autoCleanConfig 里（setting 表满列），没设过默认 30、0 关闭
const trashCleanDays = computed(() => settingStore.settings.autoCleanConfig?.trashCleanDays ?? 30)
const uiStore = useUiStore();
const emailStore = useEmailStore();
const readDetail = useMailDetail()
const userStore = useUserStore();
const sidebarStore = useSidebarStore();
const folderStore = useFolderStore();
const accountStore = useAccountStore();
const route = useRoute()

// 三栏阅读：有鼠标或视口够宽 + 开关打开 + 非草稿视图；草稿点开是编辑器，没有正文可看
const threePane = computed(() => uiStore.isThreePane && props.type !== 'draft')
const containerRef = ref<HTMLElement | null>(null)
const listWidth = ref(Math.min(720, Math.max(300, Number(localStorage.getItem('threePaneListWidth')) || 380)))
const dividerDragging = ref(false)
function startDividerDrag(e: PointerEvent) {
  e.preventDefault()
  dividerDragging.value = true
  document.body.style.userSelect = 'none'
  document.body.classList.add('pane-dragging')
  const rect = containerRef.value!.getBoundingClientRect()
  const move = (ev: PointerEvent) => {
    listWidth.value = Math.min(rect.width * 0.7, Math.max(300, ev.clientX - rect.left))
  }
  const up = () => {
    dividerDragging.value = false
    document.body.style.userSelect = ''
    document.body.classList.remove('pane-dragging')
    localStorage.setItem('threePaneListWidth', String(Math.round(listWidth.value)))
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
// 只在邮件列表路由下渲染阅读窗：去整页详情/通讯录等页面时卸载，避免与整页详情重复挂载
const isListRoute = computed(() => ['email', 'send', 'star', 'all-email', 'trash', 'spam', 'folder'].includes(String(route.name)))

function toggleReadingPane() {
  uiStore.readingPane = !uiStore.readingPane
}

// 切换文件夹时清空正文区的逻辑在 router afterEach 里（这里曾用 watch route.name，但旧视图的
// 实例在切换时正被 keep-alive 停用，watch 不可靠，新视图挂载时正文区还会短暂残留旧邮件）

// 管理员删除通知弹窗：仅全部邮件视图、开关开启、且删到别人的邮件时出现
const notifyDialog = reactive({
  visible: false,
  message: '',
  emailIds: [] as number[],
  showNotify: true,
  hasPair: false,
})

function involvesOtherUser(emailIds: number[]) {
  const myEmail = (userStore.user?.email || '').toLowerCase()
  return emailIds.some(id => {
    const item = emailList.find(e => e.emailId === id)
    return item && item.userEmail && item.userEmail.toLowerCase() !== myEmail
  })
}

// 选中的邮件里是否有带副本的（全部邮件列表才有 pairCount）
function hasPairIds(emailIds: number[]) {
  if (props.type === 'all-email') return true
  return emailIds.some(id => {
    const item = emailList.find(e => e.emailId === id)
    return item && (item.pairCount ?? 0) > 1
  })
}

function openNotifyDialog(emailIds: number[], message: string, opts: {showNotify?: boolean; hasPair?: boolean} = {}) {
  notifyDialog.emailIds = emailIds
  notifyDialog.message = message
  notifyDialog.showNotify = opts.showNotify !== false
  notifyDialog.hasPair = opts.hasPair === true
  notifyDialog.visible = true
}

// 乐观删除包装：先隐藏行再发请求，失败清标记行回来（成功后 deleteIds 信号真拼行）
function optimisticDelete(emailIds: number[], request: () => Promise<unknown>) {
  emailIds.forEach(id => emailStore.pendingRemovals.set(id, 'move'))
  emailList.forEach(item => { if (emailIds.includes(item.emailId)) item.checked = false })
  return Promise.resolve().then(request).finally(() => {
    emailIds.forEach(id => emailStore.pendingRemovals.delete(id))
  })
}

function onNotifyDialogConfirm(opts: {notify: boolean; reason: string; pair: boolean; withEmail: number}) {
  const emailIds = notifyDialog.emailIds
  optimisticDelete(emailIds, () => props.emailDelete(emailIds, opts)).then((deletedIds) => {
    // 成对删除时后端返回实际删掉的全部 id（含副本），列表按它移除
    afterDeleteSuccess(emailIds, deletedIds)
  })
}

// 删除成功后的公共收尾：提示 + 按实际删掉的 id 移除列表行 + 刷新侧边栏未读数
// deletedIds 没返回或为空时用请求时的 emailIds；silent 时不弹成功提示
// （触屏上撤销提示条代替了它，两个提示一起出会重叠）
function afterDeleteSuccess(emailIds: number[], deletedIds: unknown, { silent = false }: {silent?: boolean} = {}) {
  if (!silent) {
    ElMessage({
      message: t('delSuccessMsg'),
      type: 'success',
      plain: true
    })
  }
  emailStore.pushDeleteIds(Array.isArray(deletedIds) && deletedIds.length ? deletedIds as number[] : emailIds);
  // 删掉未读邮件会改变侧边栏未读数，立即刷新，不用等切页面
  sidebarStore.refreshUnread()
}
const loading = ref(false);
const followLoading = ref(false);
const noLoading = ref(false);
const emailList = reactive<EmailRow[]>([])
// 乐观更新（上游 4ebc26d）：删除/移出进行中的行先隐藏，失败清标记后自动回来；
// 原列表与分页游标不动。全部邮件删后仍在列表（带回收站角标），不隐藏
const visibleEmails = computed(() => {
  const {pendingRemovals, pendingMoves} = emailStore
  if (props.type === 'draft' || (!pendingRemovals.size && !pendingMoves.size)) return emailList
  return emailList.filter(item => {
    if (props.type !== 'all-email' && pendingRemovals.has(item.emailId)) return false
    const target = pendingMoves.get(item.emailId)
    return target === undefined || props.type === 'all-email' || target === (props.currentFolderId || 0)
  })
})
const expandList = reactive<{emailId: number; expand: 'loading' | 'noMoreData'}[]>([])
const total = ref(0);
// 顶栏显示的计数：数据全加载完且不在加载中时，直接数当前行数——
// total 是另外单独维护的数字，恢复邮件后它曾跟列表漂移（列表 17 行、计数 16），
// 找了一圈没定位到哪一步把它改回去的；显示层直接以行数为准，这类漂移就再也看不见了。
// 没加载完（还有下一页）或正在加载时仍用服务端总数。
const displayTotal = computed(() => (noLoading.value && !loading.value) ? visibleEmails.value.length : Math.max(0, total.value - (emailList.length - visibleEmails.value.length)));
const checkAll = ref(false);
const isIndeterminate = ref(false);
const scroll = ref(null)
const firstLoad = ref(true)
let scrollTop = 0
const latestEmail = ref<LatestEmail>()
const scrollbarRef = ref<(ComponentPublicInstance & {setScrollTop(value: number): void; scrollTo(index: number): void}) | null>(null)
// iPad can report a Mac platform when requesting desktop websites.
const isMacOS = /Mac/.test(navigator.platform) && navigator.maxTouchPoints <= 1
let reqLock = false
let isMobile = ref(innerWidth < 1367)
let skeletonRows = 0
const timePaddingRight = ref('');
const keyCount = ref(0);
const dropdownRef = ref<DropdownInstance | null>(null);
const dropdownCloseLock = ref(false);
const dropdownShow = ref(false);
// 模板菜单直接读 rightClickEmail 的字段，未右键时给空对象兜底（上游用 null + v-if 守卫，fork 菜单无此守卫）
const rightClickEmail = ref<EmailRow>({} as EmailRow);
const MAX_SELECT_COUNT = 95;
const checkedEmailCount = ref(0);
const isSelectMax = computed(() => checkedEmailCount.value >= MAX_SELECT_COUNT);
// 选择模式：有任意邮件被勾选时进入（移动端长按勾选第一封即进入；全部取消勾选即退出）
const selectMode = computed(() => checkedEmailCount.value > 0);

// 手机端返回键：勾选只是页面内状态，没进浏览器历史，按返回会直接退出网站。
// 触屏上用 history 占位法拦截一次返回：进入选择模式时 push 一条占位记录，按返回时
// popstate 触发，先取消勾选；界面内取消勾选时把占位记录吃掉，免得下次按返回没反应。
// 电脑端不动。注意：pushState 必须合并现有 history.state 再写——vue-router 把导航
// 位置（position/back/forward/scroll）存在 history.state 里，整包替换会弄坏路由的前进
// 后退记录（vue-router 自己对此有警告）；history.state 为 null 时展开是空对象，没问题。
// 已知边界：勾选后切到别的视图再按返回，返回键会同时取消勾选，属于可接受行为。
let selectHistoryPushed = false
let ignoringPopstate = false
watch(selectMode, (inSelectMode) => {
  if (uiStore.finePointer) return
  if (inSelectMode) {
    if (!selectHistoryPushed) {
      history.pushState({ ...history.state, cloudMailSelect: true }, '')
      selectHistoryPushed = true
    }
  } else if (selectHistoryPushed) {
    // 界面内已取消勾选：把占位记录吃掉，免得下次按返回没反应
    selectHistoryPushed = false
    ignoringPopstate = true
    history.back()
  }
})
function onSelectPopstate() {
  if (ignoringPopstate) {
    ignoringPopstate = false
    return
  }
  if (!selectHistoryPushed) return
  selectHistoryPushed = false
  // 复用全不选逻辑：所有勾选清除，selectMode 回到 false；此时 watch 再触发一次，
  // 但标志已清，不会重复 history.back()
  handleCheckAllChange(false)
}
let timer: ReturnType<typeof setInterval> | undefined
const position = ref(
    DOMRect.fromRect({
      x: 0,
      y: 0,
    })
)

const triggerRef = ref({
  getBoundingClientRect() {
    return position.value;
  }
})

const queryParam = reactive({
  size: 50
});

defineExpose({
  refreshList,
  silentRefresh,
  deleteEmail,
  addItem,
  handleList,
  emailList,
  firstLoad,
  latestEmail,
  noLoading,
  total
})

// 别的视图动过邮件归属后（删除/标垃圾/恢复等），本列表缓存就旧了；
// 切回来时静默重拉一次，不闪骨架屏、不回顶
let needsRefresh = false

onActivated(() => {
  if (needsRefresh) {
    needsRefresh = false
    getEmailList(true, true)
  }
  requestAnimationFrame(() => {
    const index = scrollTop / itemHeight.value
    scrollbarRef.value?.scrollTo(index);
  })
})

onMounted(() => {
  timer = setInterval(() => {
    emailList.forEach(email => {
      email.formatCreateTime = fromNow(email.createTime);
    })
  }, 1000 * 60);
  window.addEventListener('popstate', onSelectPopstate)
})

onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('popstate', onSelectPopstate)
  tuckObserver.disconnect()
  cancelAnimationFrame(tuckRaf)
})

getEmailList()

// useEventListener 随组件卸载自动解绑（上游 3669d91）；window.onresize 会被
// 后挂载的列表实例覆盖、且永不清理
useEventListener(window, 'resize', () => {
  isMobile.value = innerWidth < 1367
})

function onScroll(e: Event) {
  if (e.target instanceof Element) scrollTop = e.target.scrollTop;
}

const { arrivedState } = useScroll(() => scrollbarRef.value?.$el as HTMLElement | undefined, {
  offset: { bottom: isMobile.value ? 2200 : 1500 }
})


const list = computed(() => {
  return [...visibleEmails.value, ...expandList]
})

const itemHeight = computed(() => {
    // 三栏模式下行是堆叠式（同窄屏高度），虚拟列表的行高必须同步，否则行会重叠
    const stacked = isMobile.value || threePane.value
    if (props.type === 'all-email') {
      return innerWidth < 600 ? 136 : stacked ? 114 : 65;
    } else  {
      return stacked ? 88 : 48;
    }
})

watch(emailList, () => {
  updateHasScrollbar();
})

watch(scrollbarRef, () => {
  updateHasScrollbar();
})

// 强制刷新 (itemHeight 更改后虚拟滚动列表不会自己更新)
watch(itemHeight, () => {
  keyCount.value ++
})

watch(followLoading, (isFollowLoading) => {
  if (isFollowLoading) {
    expandList.push({
      emailId: 0,
      expand: 'loading'
    })
  } else {
    const index = expandList.findIndex(item => item.expand === 'loading')
    expandList.splice(index, 1);
  }
});

watch(noLoading, (isNoLoading) => {
  if (isNoLoading) {
    expandList.push({
      emailId: 0,
      expand: 'noMoreData'
    })
  } else {
    const index = expandList.findIndex(item => item.expand === 'noMoreData')
    expandList.splice(index, 1);
  }
})


// 监听是否到达底部
watch(() => arrivedState.bottom, (isBottom) => {
  if (isBottom && !loading.value) {
    loadData();
  }
});

watch(
    () => emailList.map(item => item.checked),
    () => {
      // 直接调 updateCheckStatus：它对空列表也算得对（计数 0、全选关），
      // 原先先把计数写成 emailList.length 再纠正是多余的错值
      updateCheckStatus();
    },
    {deep: true}
);


// 撤销删除/乐观删除时本视图已本地处理过这些 id：信号里只跳过这几封，别的 id 照常处理
// （原来是布尔标志，同一批信号里别的 id 会被连带跳过；连续两次赋值时第二次的标志
// 还会被第一次的回调消费掉）。注意：watch 默认异步执行，赋值 deleteIds 时标记已先置上，
// 回调跑到时正好跳过；回调里用掉的标记随手清掉，不留给下一次信号
const ignoreDeleteIds = new Set()
watch(() => emailStore.deleteIds, () => {
  if (!emailStore.deleteIds) return
  const allIds = Array.isArray(emailStore.deleteIds) ? emailStore.deleteIds : [emailStore.deleteIds]
  const ids = allIds.filter(id => !ignoreDeleteIds.has(id))
  allIds.forEach(id => ignoreDeleteIds.delete(id))
  if (!ids.length) return
  // 滑出删除的行已拼掉，顺手清掉残留的滑动状态（否则恢复后同 id 的行会带着偏移渲染）
  if (swipeState.emailId && ids.includes(swipeState.emailId)) {
    swipeState.emailId = null;
    swipeState.offset = 0;
    swipeState.dragging = false;
  }
  if (props.type === 'all-email') {
    // 全部邮件含已删邮件（带回收站角标）：删/恢复只改行状态不改归属，
    // 本地拼掉行是错的（刷新后行又回来）；真删后配对的发件份还会冒头，
    // 本地拼行也加不回来。直接静默重拉，以服务端为准；
    // 拉不到（正有请求在跑/网络失败）就标脏，下次切回来再拉。
    getEmailList(true, true).then(ok => { if (!ok) needsRefresh = true }).catch(() => { needsRefresh = true })
  } else {
    const removed = deleteEmail(ids)
    // 这次操作没动我这个列表（removed 为 0），说明邮件是被移进/移出别的视图了
    // （比如在垃圾箱点「不是垃圾」，邮件回到收件箱）：这个列表下次切回来时要重拉，
    // 否则还显示旧数据。删掉的行已经当场拼掉了（removed > 0），不用重拉。
    if (removed === 0) {
      needsRefresh = true
    }
  }
  // 正文区正在看的邮件被删了，一起清掉，别留着已删邮件
  if (emailStore.contentData?.email && ids.includes(emailStore.contentData.email.emailId)) {
    emailStore.contentData.email = null
  }
})

watch(() => emailStore.cancelStarEmailId, () => {
  emailList.forEach(email => {
    if (email.emailId === emailStore.cancelStarEmailId) {
      email.isStar = 0
    }
  })
})

watch(() => emailStore.addStarEmailId, () => {
  emailList.forEach(email => {
    if (email.emailId === emailStore.addStarEmailId) {
      email.isStar = 1
    }
  })
})

useEventListener(window, 'wheel', () => {
  if (dropdownShow.value) {
    dropdownRef.value?.handleClose();
  }
})

async function openReply(email: EmailRow) {
  const detail = await readDetail(email.emailId, props.type === 'all-email')
  if (detail) uiStore.writerRef?.openReply(detail)
}

async function openForward(email: EmailRow) {
  const detail = await readDetail(email.emailId, props.type === 'all-email')
  if (detail) uiStore.writerRef?.openForward(detail)
}

function visibleChange(e: boolean) {
  dropdownShow.value = e;
  dropdownCloseLock.value = true;
  setTimeout(() => {
    dropdownCloseLock.value = false;
  },1500)

  if (!e && rightClickEmail.value?.rightChecked) {
    rightClickEmail.value.rightChecked = false
  }
}

const handleContextmenu = (event: MouseEvent, email: EmailRow) => {

  // 触屏上不弹右键菜单（长按只进选择模式）；仍要 preventDefault 拦掉系统长按菜单
  if (!uiStore.finePointer) {
    event.preventDefault();
    return;
  }

  if (props.type === 'draft') {
    return
  }

  if (rightClickEmail.value?.rightChecked) {
    rightClickEmail.value.rightChecked = false
  }

  const { clientX, clientY } = event
  position.value = DOMRect.fromRect({
    x: clientX,
    y: clientY,
  })
  event.preventDefault();
  dropdownRef.value?.handleOpen();

  rightClickEmail.value = email;
  rightClickEmail.value.rightChecked = true
}

function updateHasScrollbar() {
  nextTick(() => {

    if (isMacOS) {
      timePaddingRight.value = '15px'
      return
    }

    const doc = document.querySelector('.virtual');
    if (doc) {
      if (doc.scrollHeight > doc.clientHeight) {
        timePaddingRight.value = '6px';
      } else {
        timePaddingRight.value = '15px'
      }
    }
  })
}

function getSkeletonRows() {
  if (emailList.length > 20) return skeletonRows = 20
  if (emailList.length === 0) return skeletonRows = 1
  skeletonRows = emailList.length
}

const accountShow = computed(() => {
  return uiStore.accountShow && settingStore.settings.manyEmail === settingConst.manyEmail.OPEN
})

async function starChange(email: EmailRow) {
  if (!props.starAdd || !props.starCancel) return
  const previous = email.isStar
  const adding = previous !== emailConst.isStar.YES
  if (adding && !props.allowStar) return
  const isStar = adding ? emailConst.isStar.YES : emailConst.isStar.NO
  email.isStar = isStar
  try {
    await (adding ? props.starAdd(email.emailId) : props.starCancel(email.emailId))
  } catch (error) {
    email.isStar = previous
    console.error(error)
    return
  }
  emailStore.updateCachedEmail(email.emailId, {isStar})
  if (adding) props.starSuccess?.(email)
  else props.cancelSuccess?.(email)
}

function changeAccountShow() {
  if (props.customAccountToggle) {
    emit('account-toggle')
    return
  }
  uiStore.accountShow = !uiStore.accountShow;
}

// 未勾选时点批量操作：按钮不置灰（用户 2026-11-21 要求），直接弹提示；各批量操作入口都先过这一关
function requireSelection() {
  if (getSelectedMailsIds().length === 0) {
    ElMessage({message: t('noSelectedEmail'), type: 'warning', plain: true})
    return false
  }
  return true
}

const handleRead = () => {
  if (!requireSelection()) return
  // 只标收到的邮件：发件份的 unread 没意义（上游 ee25962）
  const emailIds = emailList.filter(item => item.checked && item.type === 0).map(item => item.emailId);
  optimisticRead(emailIds, emailConst.unread.READ, () => props.emailRead!(emailIds));
}

const handleUnread = () => {
  if (!requireSelection()) return
  const emailIds = emailList.filter(item => item.checked && item.type === 0).map(item => item.emailId);
  optimisticRead(emailIds, emailConst.unread.UNREAD, () => props.emailUnread!(emailIds));
}

// 触屏 ⋮ 菜单里的标为垃圾邮件：批量版的 rightSpam（收件箱视图传了 emailSpam 才有这项）
function handleSpamSelected() {
  if (!props.emailSpam) return;
  if (!requireSelection()) return
  // 批量标垃圾是破坏性批量操作（邮件会离开收件箱），加二次确认，跟批量删除一致
  ElMessageBox.confirm(t('markSpamSelectedConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {
    props.emailSpam!(getSelectedMailsIds());
  })
}

// 「移动到」的目标：当前账号的文件夹（当前文件夹不列出来，移过去等于没移）；
// 收件箱视图里不用「移回收件箱」，文件夹/全部邮件视图里才有
// 正在创建中的临时行不列出来：它还没有真实 id，移进去后端会报文件夹不存在
const canDelete = computed(() => hasPerm(props.type === 'all-email' ? 'all-email:delete' : 'email:delete'))
const moveTargets = computed(() =>
  folderStore.folders.filter(f => !f._pending && f.folderId !== props.currentFolderId)
)
const showMoveToInbox = computed(() => props.type !== 'email')

// 移动到文件夹：只对收到的邮件开放（全部邮件视图里可能混着发件份，type=1 的过滤掉）；
// 没有可移的就提示，不调接口
// 可移动的邮件：勾选的、收到的（全部邮件视图里发件份 type=1 不算）、
// 且属于当前账号的（聚合收件箱里别账号的邮件不能移进当前账号的文件夹）
function getMovableIds() {
  return emailList
    .filter(item => item.checked
      && (props.type !== 'all-email' || item.type === 0)
      && item.accountId === accountStore.currentAccountId)
    .map(item => item.emailId)
}
function handleMoveSelected(folderId: number) {
  if (!props.emailMove) return
  if (!requireSelection()) return
  const emailIds = getMovableIds()
  if (!emailIds.length) {
    ElMessage({message: t('noMovableEmail'), type: 'warning', plain: true})
    return
  }
  optimisticMove(emailIds, folderId, () => props.emailMove!(emailIds, folderId))
}
function rightMove(folderId: number) {
  if (!props.emailMove) return
  optimisticMove([rightClickEmail.value.emailId], folderId,
    () => props.emailMove!([rightClickEmail.value.emailId], folderId))
}

// 乐观移动（上游 4ebc26d）：先隐藏移出行，失败清标记回来；
// 成功后视图自己的 emailMove 实现会发 deleteIds 信号真拼行
function optimisticMove(emailIds: number[], folderId: number, request: () => Promise<unknown>) {
  emailIds.forEach(id => emailStore.pendingMoves.set(id, folderId))
  emailList.forEach(item => { if (emailIds.includes(item.emailId)) item.checked = false })
  Promise.resolve().then(request).finally(() => {
    emailIds.forEach(id => emailStore.pendingMoves.delete(id))
  })
}

// 「新建文件夹」入口（上游 ee25962）：打开全局新建弹窗，建好后把邮件直接移进去。
// 回收站不给这个入口（移进文件夹不等于恢复，回收站走恢复到已有文件夹）
function createFolderForSelected() {
  if (!requireSelection()) return
  const emailIds = getMovableIds()
  if (!emailIds.length) {
    ElMessage({message: t('noMovableEmail'), type: 'warning', plain: true})
    return
  }
  uiStore.openFolderEditor(emailIds, accountStore.currentAccountId)
}
function createFolderForRight() {
  const ids = rightClickEmail.value.checked ? getMovableIds() : [rightClickEmail.value.emailId]
  uiStore.openFolderEditor(ids, accountStore.currentAccountId)
}

// 「标记为」下拉有没有可点的项：标已读/未读、星标/取消星标、标为垃圾，
// 一项都没有就不显示下拉（回收站、草稿箱都没有这些操作）
const hasMarkActions = computed(() => {
  return (props.showUnread && (props.emailRead || props.emailUnread))
    || !!props.starAdd || !!props.starCancel || !!props.emailSpam
})

// 顶栏按钮按实际宽度自动收进 ⋮ 菜单（用户 2026-11-21 定的规矩）：放不下一行时从右
// 往左依次收（导出 → 专属按钮 → 标记为 → 删除，刷新永远不收），窗口变宽再自动放
// 出来。量的是 .header-left 的实际渲染宽度（scrollWidth 对 clientWidth），不是窗口
// 宽度，所以三栏窄列、电脑窄窗口、手机宽字体都按实测走，不用写死断点；
// 专属按钮是一组一起收（垃圾邮件的移回收件箱和清空同进同出），省得父视图逐个判断。
const headerLeftRef = ref<HTMLElement | null>(null)
const slots = useSlots()
const tucked = reactive<Record<string, boolean>>({ export: false, slot: false, mark: false, delete: false, move: false })
// 收的顺序跟顶栏从右往左一致：导出 → 专属按钮 → 删除 → 移动到 → 标记为
const TUCK_ORDER: string[] = ['export', 'slot', 'delete', 'move', 'mark']
// 各按钮当前是否在顶栏上渲染（没渲染的就不用收）：导出只在电脑端顶栏有，专属按钮
// 看父视图有没有传 #first，标记为看有没有可标记的操作，删除一直有
const tuckableVisible = computed<Record<string, unknown>>(() => ({
  export: uiStore.finePointer && !['draft', 'spam', 'trash'].includes(props.type),
  slot: !!slots.first,
  mark: hasMarkActions.value,
  delete: true,
  move: !!props.emailMove,
}))
// ⋮ 菜单里的导出项：触屏常驻（顶栏没它的位置），电脑端只在导出被收进来时出现
const showExportItem = computed(() =>
  !['draft', 'spam', 'trash'].includes(props.type) && (!uiStore.finePointer || tucked.export))
// ⋮ 触发器：菜单里有任何一项就显示（电脑窄窗口、手机、三栏窄列都一样，不分设备）
const showMoreMenu = computed(() =>
  showExportItem.value
  || (tucked.slot && !!slots.overflow)
  || (tucked.mark && hasMarkActions.value)
  || (tucked.move && !!props.emailMove)
  || tucked.delete)
let tuckRaf = 0
let tuckRunning = false
let tuckQueued = false
async function updateTuck() {
  const el = headerLeftRef.value
  if (!el || tuckRunning) return
  tuckRunning = true
  try {
    // 先全部放出来量满宽，再从右往左一个一个收，直到放得下；每收一个都重测，
    // ⋮ 触发器出现后占的宽度也算在内，不会收少了
    tucked.export = tucked.slot = tucked.mark = tucked.delete = tucked.move = false
    await nextTick()
    for (let i = 0; i < TUCK_ORDER.length; i++) {
      if (el.scrollWidth <= el.clientWidth + 1) break
      const key = TUCK_ORDER.find(k => !tucked[k] && tuckableVisible.value[k])
      if (!key) break
      tucked[key] = true
      await nextTick()
    }
  } finally {
    tuckRunning = false
    if (tuckQueued) { tuckQueued = false; scheduleTuck() }
  }
}
function scheduleTuck() {
  if (tuckRunning) { tuckQueued = true; return }
  cancelAnimationFrame(tuckRaf)
  tuckRaf = requestAnimationFrame(updateTuck)
}
// 顶栏宽度一变就重算（窗口拉窄拉宽、三栏切换、切视图）；keyCount 换 key 重挂载时
// ref 会先变 null 再变新元素，watch 里重新监听新元素
const tuckObserver = new ResizeObserver(() => scheduleTuck())
watch(headerLeftRef, (el, prevEl) => {
  if (prevEl) tuckObserver.unobserve(prevEl)
  if (el) { tuckObserver.observe(el); scheduleTuck() }
})
// 计数文字变宽（共 7 封 → 共 43 封）也会挤顶栏，顶栏本身宽度没变、ResizeObserver
// 听不到，单独 watch；标记为有没有、触屏还是鼠标变了也重算
watch([displayTotal, hasMarkActions, () => uiStore.finePointer], () => scheduleTuck())

// 「标记为」菜单里的批量星标/取消星标：逐封走单封 starChange 的逻辑（乐观更新行状态，
// 成功后同步星标视图，失败回滚该封）；星标 API 是单封接口，批量只能逐封调
function handleStarSelected() {
  if (!props.starAdd) return
  if (!requireSelection()) return
  emailList.filter(e => e.checked && !e.isStar).forEach(email => {
    email.isStar = 1
    props.starAdd!(email.emailId).then(() => {
      email.isStar = 1
      props.starSuccess?.(email)
    }).catch(e => {
      console.error(e)
      email.isStar = 0
    })
  })
}

function handleUnstarSelected() {
  if (!props.starCancel) return
  if (!requireSelection()) return
  emailList.filter(e => e.checked && e.isStar).forEach(email => {
    email.isStar = 0
    props.starCancel!(email.emailId).then(() => {
      email.isStar = 0
      props.cancelSuccess?.(email)
    }).catch(e => {
      console.error(e)
      email.isStar = 1
    })
  })
}

function emailRead(emailId: number) {
  optimisticRead([emailId], emailConst.unread.READ, () => props.emailRead!([emailId]));
}

function emailUnread(emailId: number) {
  optimisticRead([emailId], emailConst.unread.UNREAD, () => props.emailUnread!([emailId]));
}

// 乐观标已读/未读（上游 4ebc26d）：先翻本地状态，请求失败翻回来
function optimisticRead(emailIds: number[], unread: ReadFlag, request: () => Promise<unknown>) {
  const prev = emailIds.map(id => emailList.find(e => e.emailId === id)?.unread)
  emailIds.forEach(id => emailStore.pendingReads.set(id, unread))
  if (unread === emailConst.unread.READ) localRead(emailIds); else localUnread(emailIds)
  Promise.resolve().then(request).catch(() => {
    emailIds.forEach((id, i) => {
      const item = emailList.find(e => e.emailId === id)
      if (item && prev[i] !== undefined) item.unread = prev[i]
    })
  }).finally(() => emailIds.forEach(id => emailStore.pendingReads.delete(id)))
}

function localRead(emailIds: number[]) {
  emailIds.forEach(emailId => {
    const index = emailList.findIndex(email => email.emailId === emailId);
    if (index > -1) {
      emailList[index].unread = emailConst.unread.READ;
      emailList[index].checked = false;
    }
  })
}

// 标为未读的本地状态：localRead 的镜像，行变回加粗 + 蓝点，勾选清除
function localUnread(emailIds: number[]) {
  emailIds.forEach(emailId => {
    const index = emailList.findIndex(email => email.emailId === emailId);
    if (index > -1) {
      emailList[index].unread = emailConst.unread.UNREAD;
      emailList[index].checked = false;
    }
  })
}

// 未读样式（加粗 + 蓝点）只给收到的邮件：发件份在库里 unread 也是 0（保存时没置已读），
// 只看 unread 会把已发邮件错标成未读——全部邮件视图同时有收发两份时尤其明显
function isUnreadRow(item: EmailRow) {
  return props.showUnread && item.unread === emailConst.unread.UNREAD && item.type === 0
}

function rightRestore(emailId: number) {
  if (!props.emailRestore) {
    return;
  }
  props.emailRestore([emailId])
}

function rightSpam(emailId: number) {
  if (!props.emailSpam) {
    return;
  }
  props.emailSpam([emailId])
}

// 右键菜单：把发件人加进通讯录（只对收到的邮件显示，已发送的发件人是自己）
// 先弹确认框把名字和邮箱亮出来，确认了才加
async function addSenderToContacts(email: EmailRow) {
  const senderEmail = String(email.sendEmail || '').trim()
  if (!senderEmail) {
    return
  }
  try {
    await ElMessageBox.confirm(
      t('addToContactsConfirm', {name: email.name || senderEmail, email: senderEmail}),
      {confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'info'}
    )
  } catch {
    return
  }
  try {
    const found = await contactSuggest(senderEmail)
    const exists = (found || []).some(c => String(c.email || '').toLowerCase() === senderEmail.toLowerCase())
    if (exists) {
      ElMessage({message: t('alreadyInContacts'), type: 'info', plain: true})
      return
    }
    await contactAdd({name: email.name || '', email: senderEmail})
    ElMessage({message: t('addedToContacts'), type: 'success', plain: true})
  } catch (e) {
    // 失败提示由 axios 拦截器统一弹出，这里只记日志
    console.error(e)
  }
}

function doExport(emailIds: number[]) {
  emailExport(emailIds).then(res => {
    downloadExport(res);
  }).catch(e => {
    console.error(e);
    ElMessage({message: t('exportFailed'), type: 'error', plain: true});
  });
}

function handleExport() {
  if (!requireSelection()) return
  doExport(getSelectedMailsIds());
}

function rightExport(emailId: number) {
  doExport([emailId]);
}

// silent：左滑删除时不弹成功提示，改由撤销提示条接手（右键菜单仍弹提示）
function rightDelete(emailId: number, { silent = false }: { silent?: boolean } = {}) {

  if (props.type === 'all-email' || props.type === 'trash') {
    if (props.type === 'all-email') {
      const showNotify = isAdminDelNotifyEnabled() && involvesOtherUser([emailId])
      const hasPair = hasPairIds([emailId])
      if (showNotify || hasPair) {
        openNotifyDialog([emailId], t('delOneEmailConfirm'), {showNotify, hasPair})
        // 通知弹窗是独立对话框、结果不走 Promise：先当没删成，让行滑回来；
        // 用户在弹窗里确认后行再直接消失
        return Promise.resolve(false)
      }
    }
    return ElMessageBox.confirm(props.type === 'trash' ? t('delForeverOneConfirm') : t('delOneEmailConfirm'), {
      confirmButtonText: t('confirm'),
      cancelButtonText: t('cancel'),
      type: 'warning'
    }).then(() => {
      return optimisticDelete([emailId], () => props.emailDelete([emailId])).then(() => {
        if (!silent) {
          ElMessage({
            message: t('delSuccessMsg'),
            type: 'success',
            plain: true
          })
        }
        emailStore.pushDeleteIds([emailId]);
        // 删掉未读邮件会改变侧边栏未读数，立即刷新（左滑删除也走这里）
        sidebarStore.refreshUnread()
        return true
      }).catch(() => false)
    }).catch(() => false)
  }
  return optimisticDelete([emailId], () => props.emailDelete([emailId])).then(() => {
    if (!silent) {
      ElMessage({
        message: t('delSuccessMsg'),
        type: 'success',
        plain: true
      })
    }
    emailStore.pushDeleteIds([emailId]);
    // 删掉未读邮件会改变侧边栏未读数，立即刷新（左滑删除也走这里）
    sidebarStore.refreshUnread()
    return true
  }).catch(() => false)
}

function handleSearch(type: string, value?: string | null) {
  emit('right-search', type, value ?? '');
}

async function copyCode(code: string) {
  try {
    await navigator.clipboard.writeText(code);
    ElMessage({
      message: t('copySuccessMsg'),
      type: 'success',
      plain: true
    })
  } catch (err) {
    console.error(`${t('copyFailMsg')}:`, err);
    ElMessage({
      message: t('copyFailMsg'),
      type: 'error',
      plain: true
    })
  }
}

function handleDelete() {
  if (!requireSelection()) return
  if (props.type === 'all-email') {
    const emailIds = getSelectedMailsIds();
    const showNotify = isAdminDelNotifyEnabled() && involvesOtherUser(emailIds)
    const hasPair = hasPairIds(emailIds)
    if (showNotify || hasPair) {
      openNotifyDialog(emailIds, t('delEmailsConfirm'), {showNotify, hasPair})
      return
    }
  }
  ElMessageBox.confirm(props.type === 'trash' ? t('delForeverConfirm') : t('delEmailsConfirm'), {
    confirmButtonText: t('confirm'),
    cancelButtonText: t('cancel'),
    type: 'warning'
  }).then(() => {

    if (props.type === 'draft') {
      const draftIds = getSelectedDraftsIds();
      emit('delete-draft', draftIds);
      return;
    }

    const emailIds = getSelectedMailsIds();
    // 触屏工具栏删除加撤销（用户 2026-11-21：手机上误删除恢复太麻烦，桌面不需要）：
    // 删之前先把行对象与原下标快照下来——成功后 deleteIds 信号会把行拼掉，撤销时按快照
    // 原样插回去；回收站是彻底删除、草稿删了进不了回收站、全部邮件是管理员视图，
    // 这三种不给撤销
    const toolbarUndo = !uiStore.finePointer && ['email', 'star', 'spam', 'send'].includes(props.type)
    const undoItems = toolbarUndo ? emailIds.map(id => {
      const index = emailList.findIndex(e => e.emailId === id)
      return { emailId: id, email: index > -1 ? emailList[index] : null, index }
    }) : []
    optimisticDelete(emailIds, () => props.emailDelete(emailIds)).then(() => {
      afterDeleteSuccess(emailIds, undefined, { silent: toolbarUndo })
      if (toolbarUndo) showUndoToast('delete', undoItems)
    })
  })
}

// 从当前列表移除命中的行。多个列表收到相同的 ID，只按实际移除数扣减总数。
function deleteEmail(emailIds: number[]) {
  const before = emailList.length
  for (let i = emailList.length - 1; i >= 0; i--) {
    if (emailIds.includes(emailList[i].emailId)) emailList.splice(i, 1)
  }
  const removed = before - emailList.length
  // 删完总数马上跟着变（只按实际从列表里移除的行数减）
  if (removed > 0) {
    total.value = Math.max(0, total.value - removed)
  }
  // 全部数据已加载完时，计数以实际行数为准（跟拉列表时的兜底同理）
  if (noLoading.value) total.value = emailList.length
  if (emailList.length < queryParam.size && !noLoading.value) {
    // 补拉被 reqLock 挡住（正有请求在跑）时 getEmailList 返回 false：标脏，下次切回来再拉，
    // 否则列表一直偏短（原来返回值被丢弃，没人重试）
    getEmailList().then(ok => { if (!ok) needsRefresh = true }).catch(() => { needsRefresh = true })
  }
  return removed
}

function addItem(email: EmailRow) {
  if (props.type === 'star') {
    const filters = emailStore.mailboxSearches.star
    if (filters?.text || filters?.startDate || filters?.endDate) {
      refreshList()
      return false
    }
  }

  const existIndex = emailList.findIndex(item => item.emailId === email.emailId)

  if (existIndex > -1) {
    return false;
  }

  // 同一封邮件在不同列表中的搜索条件可能不同。
  email = {...email}
  email.formatCreateTime = fromNow(email.createTime);
  if (latestEmail.value && email.emailId > latestEmail.value.emailId) {
    latestEmail.value.emailId = email.emailId
  }

  if (props.timeSort === timeSortConst.ASC) {
    if (noLoading.value) {
      handleList([email]);
      emailList.push(email);
    }

    total.value++
    return true;
  }


  const index = emailList.findIndex(item => item.emailId < email.emailId)

  if (index !== -1) {
    handleList([email]);
    emailList.splice(index, 0, email);
  } else {
    if (noLoading.value) {
      handleList([email]);
      emailList.push(email);
    }
  }

  total.value++
  return true;
}

function handleCheckAllChange(val: boolean | string | number) {
  if (val) {
    let count = 0;
    emailList.forEach(item => {
      if (count < MAX_SELECT_COUNT) {
        item.checked = true;
        count++;
      } else {
        item.checked = false;
      }
    });
  } else {
    emailList.forEach(item => item.checked = false);
  }
  isIndeterminate.value = false;
}

// 获取选中的邮件列表id
function getSelectedMailsIds() {
  return emailList.filter(item => item.checked).map(item => item.emailId);
}

function getSelectedDraftsIds() {
  return emailList.filter(item => item.checked).map(item => item.draftId);
}

function updateCheckStatus() {
  const checkedCount = emailList.filter(item => item.checked).length;
  checkedEmailCount.value = checkedCount;
  const atMax = checkedCount >= MAX_SELECT_COUNT;
  checkAll.value = emailList.length > 0 && (checkedCount === emailList.length || atMax);
  isIndeterminate.value = checkedCount > 0 && !checkAll.value;
}

function toggleRowChecked(email: EmailRow) {
  if (!email.checked && isSelectMax.value) {
    return
  }
  email.checked = !email.checked
}

// 悬停预取（上游 a3c4c73）：鼠标停在行上 120ms 才拉详情进内存缓存，点开即出正文；
// 触屏 pointerType 不是 mouse、直接跳过，不受影响；正文只进内存、绝不跨会话存
let hoverTimer: ReturnType<typeof setTimeout> | undefined
function cancelPrefetch() {
  clearTimeout(hoverTimer)
}
function schedulePrefetch(event: PointerEvent, id: number) {
  cancelPrefetch()
  if (event.pointerType !== 'mouse' || !id || props.type === 'draft') return
  const row = event.currentTarget
  if (!(row instanceof Element)) return
  const admin = props.type === 'all-email'
  hoverTimer = setTimeout(() => {
    if (!row.isConnected || !row.matches(':hover') || checkedEmailCount.value || dropdownShow.value) return
    if (!emailStore.cachedDetail(id, admin)) emailStore.loadDetail(id, admin, true).catch(() => {})
  }, 120)
}
watch(() => accountStore.currentAccountId, cancelPrefetch, {flush: 'sync'})
onDeactivated(cancelPrefetch)
onUnmounted(cancelPrefetch)

// 列表副本图标：点开同批副本列表，点行打开那份（管理区）
const pairsVisible = ref(false)
const pairsLoading = ref(false)
const pairRows = ref<EmailRow[]>([])
async function openPairs(item: EmailRow) {
  pairsVisible.value = true
  pairsLoading.value = true
  try {
    pairRows.value = await emailPairs(item.emailId, true)
  } finally {
    pairsLoading.value = false
  }
}
function openPair(row: EmailRow) {
  pairsVisible.value = false
  emit('jump', {...row, pairCount: pairRows.value.length})
}

function jumpDetails(email: EmailRow) {
  cancelPrefetch()

  // 长按勾选后手指抬起会合成一次 click，直接放行会把刚勾上的又取消掉
  if (Date.now() < suppressClickUntil) return;

  if (dropdownShow.value) {
    dropdownRef.value?.handleClose();
    return;
  }

  if (!dropdownCloseLock.value) {
    const sel = window.getSelection();
    if (sel?.toString().trim()) {
      return
    }
  }

  if (checkedEmailCount.value > 0) {
    toggleRowChecked(email)
    return
  }

  emit('jump', email)
}


function getEmailList(refresh = false, silent = false) {

  if (reqLock) return Promise.resolve(false);

  let emailId = emailList.at(-1)?.emailId ?? 0;

  reqLock = true

  if (!refresh) {

    if (loading.value || noLoading.value) {
      reqLock = false
      return Promise.resolve(false)
    }

  } else {
    emailId = 0
    // 静默刷新（切回脏列表时用）：不闪骨架屏、不回顶，数据到了直接换掉
    if (!silent) {
      getSkeletonRows()
      loading.value = true
      scrollTop = 0
    }
  }

  if (emailList.length === 0) {
    loading.value = true
  } else {
    followLoading.value = !refresh;
  }
  let start = Date.now();

  // 回收站按创建时间和 ID 翻页。刷新时清空两个游标，从最新一页开始。
  return props.getEmailList(emailId, queryParam.size, emailId ? emailList.at(-1)?.createTime : undefined).then(async data => {
    let end = Date.now();
    let duration = end - start;
    if (duration < 300 && !emailId) {
        await sleep(300 - duration)
    }
    firstLoad.value = false

    let list = data.list.map(item => ({
      ...item,
      checked: false
    }));


    if (refresh) {
      emailList.length = 0
    }

    // 翻页接口不再返回 total/latestEmail，只在第一页更新
    if (!emailId) {
      latestEmail.value = data.latestEmail
      total.value = data.total ?? list.length
    }

    handleList(list);
    emailList.push(...list);
    if (refresh && !silent) scrollbarRef.value?.setScrollTop(0);

    noLoading.value = data.list.length < queryParam.size;
    followLoading.value = data.list.length >= queryParam.size;

    // 全部数据已加载完（没更多页）时，计数就该等于当前行数；
    // 兜底：本地增减计数可能与服务端总数漂移（比如恢复邮件后计数少 1），
    // 以实际行数为准，计数永远跟列表一致
    if (noLoading.value) total.value = emailList.length
    return true;
  }).finally(() => {
    loading.value = false
    reqLock = false
  })
}

// 发件人头像：品牌 logo（白底圆圈）或首字母 + 哈希取色的圆底。
// 品牌 logo 不用手维护名单：谷歌/微软用内置多彩版（图标库里是单色的不好看），
// 其余一律走 /api/brand-icon，由 Worker 按发件域名去 Simple Icons（约 3000 个品牌）取，
// 未收录的 404，前端回落首字母头像。
const BUNDLED_BRANDS: Record<string, string> = {
  'google.com': 'google',
  'microsoft.com': 'microsoft',
};
// 免费邮箱域名：发件人用的服务商、不是发件方本身，不出品牌 logo
//（后端 brand-icon-service 里有一份同样的表，两边改要同步）
const FREEMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'live.cn', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'yahoo.com', 'yahoo.cn', 'ymail.com',
  'qq.com', 'foxmail.com',
  '163.com', '126.com', 'yeah.net',
  'sina.com', 'sina.cn', 'sohu.com', 'tom.com',
  '139.com', '189.cn', 'aliyun.com',
  'protonmail.com', 'proton.me', 'pm.me',
  'tutanota.com', 'tuta.io',
  'zoho.com', 'yandex.com', 'yandex.ru',
  'mail.com', 'gmx.com', 'gmx.net', 'aol.com',
];
function domainMatches(domain: string, base: string) {
  return domain === base || domain.endsWith('.' + base);
}
function avatarFor(email: EmailRow) {
  const name = (email.name || '').trim();
  const addr = (email.sendEmail || email.toEmail || '').trim();
  const domain = (addr.split('@')[1] || '').toLowerCase();
  let brand: string | null = null;
  let brandDomain: string | null = null;
  if (domain && !FREEMAIL_DOMAINS.some(base => domainMatches(domain, base))) {
    for (const base in BUNDLED_BRANDS) {
      if (domainMatches(domain, base)) {
        brand = BUNDLED_BRANDS[base];
        break;
      }
    }
    if (!brand) brandDomain = domain;
  }
  const {letter, color} = avatarLetter(name, addr);
  return {letter, color, brand, brandDomain};
}
// 是否显示品牌图（内置或接口取到的；加载失败后回落首字母）
function showBrandImg(item: EmailRow) {
  return (item.avatarBrand || item.avatarBrandDomain) && !item.brandFailed;
}

// 移动端长按进入选择模式（Gmail 做法：默认无复选框，长按勾选）
let longPressTimer: ReturnType<typeof setTimeout> | undefined;
let touchStartX = 0, touchStartY = 0;
let suppressClickUntil = 0;
let pressingEmail: EmailRow | null = null;

// 手机端左滑右滑手势（Gmail 做法）：左滑删除、右滑标已读/未读切换。
// 只在触屏设备上启用（finePointer 为 false）；回收站左滑是彻底删除，靠确认弹窗兜底
// （rightDelete 里 trash 分支本来就有确认框），删了找不回来所以不弹撤销提示；
// 右滑在回收站/草稿箱/全部邮件/已发送不动（没传已读/未读 handler，见 canSwipeRight）。
// 偏移状态只记一封邮件（单指同时只能滑一行），跟 emailId 绑定：虚拟列表把行复用给
// 另一封邮件时条件不成立、偏移自动不显示，不会串行。
const SWIPE_VIEWS = ['email', 'star', 'spam', 'all-email', 'send', 'trash']
const swipeEnabled = computed(() => !uiStore.finePointer && SWIPE_VIEWS.includes(props.type))
const swipeState = reactive<{emailId: number | null; offset: number; dragging: boolean}>({ emailId: null, offset: 0, dragging: false })
let swipeEmail: EmailRow | null = null
let swipeRowWidth = 0
let swipeDecision = 'pending' // pending：还没定方向 | swipe：横滑 | scroll：竖滑滚动
function swipeThreshold() {
  // 触发阈值：约行宽 30%，夹在 80–120px 之间（用户手机约 390px 宽时约 117px）
  return Math.max(80, Math.min(120, swipeRowWidth * 0.3))
}
// 右滑标已读/未读只在收件箱/星标/垃圾箱且是收到的邮件时可用（照右键菜单的条件）：
// 全部邮件与已发送视图没传 read/unread handler，发件份的未读状态本身也没意义
function canSwipeRight(item: EmailRow) {
  return ['email', 'star', 'spam'].includes(props.type) && item.type === 0 && props.emailRead && props.emailUnread
}
function swipeStyle(item: EmailRow) {
  if (swipeState.emailId !== item.emailId || swipeState.offset === 0) return {}
  return { transform: `translateX(${swipeState.offset}px)` }
}
// 左滑删除：走右键单封删除的现有流程（全部邮件视图里含确认框与管理员删他人邮件的通知弹窗，不能绕过）
// 返回 Promise：删成功 true，取消/失败 false（滑动动画靠它决定行滑回来还是保持滑出；
// 成功时由调用方弹撤销提示条，所以这里 silent，不弹成功提示）
function swipeDelete(email: EmailRow) {
  return rightDelete(email.emailId, { silent: true })
}
// 右滑标已读/未读切换：走现有 handler（视图层成功后会刷新侧边栏未读数）
function swipeToggleRead(email: EmailRow) {
  if (email.unread === emailConst.unread.UNREAD) {
    emailRead(email.emailId)
  } else {
    emailUnread(email.emailId)
  }
}
// 撤销提示条（Gmail 式 snackbar）：动作已立即执行，提示 5 秒内点撤销就反向操作；
// 只保留最新一次操作（再来一次就替换掉上一次，之前那次就此定案）；超时后提示消失。
// items 是本次操作的邮件：删除带 {emailId, email, index}（撤销时原样插回去），
// 标已读/未读只带 {emailId}；工具栏批量删除一次可删多封，所以是数组不是单封。
type UndoItem = {emailId: number; email?: EmailRow | null; index?: number}
const undoToast = reactive<{visible: boolean; text: string; action: string | null; items: UndoItem[]}>({ visible: false, text: '', action: null, items: [] })
// 撤销恢复动效：刚插回来的行带 row-restored 类长出来（0.28s），跑完清除
const restoredEmailIds = reactive(new Set<number>())
// 乐观删除进行中的接口（每封一个槽位）：撤销要等它落定后再发恢复（否则恢复先落、
// 删除后落，邮件最后还是进了回收站）；连续左滑删两封时单槽位会被后一次覆盖，
// 先一次的 finally 还会把后一次的句柄清掉，撤销就抢跑，所以按 emailId 分槽
const pendingDeletes = new Map<number, Promise<void>>()
let restoreAnimTimer: ReturnType<typeof setTimeout> | undefined
let undoToastTimer: ReturnType<typeof setTimeout> | undefined
const UNDO_TOAST_MS = 5000
function showUndoToast(action: string, items: UndoItem[]) {
  clearTimeout(undoToastTimer)
  undoToast.action = action
  undoToast.items = items
  undoToast.text = action === 'delete'
    ? (items.length > 1 ? t('undoDeletedBatch', { count: items.length }) : t('undoDeleted'))
    : action === 'markRead' ? t('undoMarkedRead') : t('undoMarkedUnread')
  undoToast.visible = true
  undoToastTimer = setTimeout(() => { undoToast.visible = false }, UNDO_TOAST_MS)
}
function handleUndoToast() {
  clearTimeout(undoToastTimer)
  const { action, items } = undoToast
  undoToast.visible = false
  undoToast.action = null
  undoToast.items = []
  if (!items.length) return
  if (action === 'delete') {
    // 撤销删除：本地先把行放回去（带长出来动效），不整列重拉——静默重拉会清空
    // 再重建所有行，虚拟列表全量重渲染，手机上看就是卡一下（用户 2026-11-21 反馈）；
    // 服务端恢复等删接口落定后再发（乐观删除的接口可能还在跑，直接恢复会抢跑）；
    // 恢复成功后等动效跑完（350ms）再发 deleteIds 信号让别的视图更新：它们的重拉
    // 会抢主线程，跟动效抢同一帧，动效就卡成闪烁；本视图已本地恢复、跳过信号
    const emailIds = items.map(it => it.emailId)
    // 有行对象缺失（不在当前列表里）时本地插不回去，服务端恢复成功后再静默重拉补回来
    const missingLocal = items.some(it => !it.email)
    const restoreLocal = () => {
      if (props.type === 'all-email') {
        // 全部邮件里行没走、只是多了回收站角标：本地把角标摘掉即可
        let found = false
        for (const it of items) {
          const row = emailList.find(e => e.emailId === it.emailId)
          if (row) {
            row.isDel = 0
            row.isDelContent = ''
            found = true
          }
        }
        if (!found) silentRefresh()
        return
      }
      // 批量恢复：按原下标从小到大插——先插的都在后面要插的位置之前，目标下标正好对上；
      // 从大到小插是错的（删时倒序才对，插回去要正序，batch 30 验证 T2c 抓到过：C 被插到了 B 后面）
      const toInsert = items.filter(it => it.email && !emailList.some(e => e.emailId === it.emailId))
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      for (const it of toInsert) {
        // 删时行是滑出去的，swipeState 还指着这封邮件：不先清掉，恢复的行会带着
        // 偏移渲染（红底露着、行在屏幕外），之后才滑回来，看着像倒放（用户 2026-11-21 反馈）
        if (swipeState.emailId === it.emailId) {
          swipeState.emailId = null
          swipeState.offset = 0
          swipeState.dragging = false
        }
        // 品牌头像重新加载前先显示首字母占位（brandLoaded 是旧值 true，新 img 还没到会闪白圈）
        it.email!.brandLoaded = false
        // 工具栏删除的快照带勾选状态（删时行是勾上的）：撤销只恢复邮件、不恢复勾选，
        // 不清掉的话列表一直卡在多选模式，点行变成勾选、打不开详情（batch 30 验证 T3 抓到过）
        it.email!.checked = false
        const at = Math.max(0, Math.min((it.index ?? -1) < 0 ? emailList.length : it.index!, emailList.length))
        emailList.splice(at, 0, it.email!)
        restoredEmailIds.add(it.emailId)
      }
      if (toInsert.length) {
        clearTimeout(restoreAnimTimer)
        restoreAnimTimer = setTimeout(() => { restoredEmailIds.clear() }, 320)
        if (noLoading.value) total.value = emailList.length
        else total.value += toInsert.length
      }
    }
    const restoreServer = () => emailRestore(emailIds).then(() => {
      sidebarStore.refreshUnread()
      if (missingLocal) silentRefresh()
      setTimeout(() => {
        emailIds.forEach(id => ignoreDeleteIds.add(id))
        emailStore.pushDeleteIds(emailIds)
      }, 350)
    }).catch(e => {
      console.error(e)
      // 服务端恢复失败：本地刚放回去的行再拿掉，别留个假的在列表里
      if (props.type === 'all-email') {
        for (const it of items) {
          const row = emailList.find(e => e.emailId === it.emailId)
          if (row) {
            row.isDel = 2
            row.isDelContent = t('movedToTrash')
          }
        }
      } else {
        let removed = 0
        for (const it of items) {
          const at = emailList.findIndex(e => e.emailId === it.emailId)
          if (at > -1) {
            emailList.splice(at, 1)
            removed++
          }
        }
        if (removed) {
          if (noLoading.value) total.value = emailList.length
          else total.value = Math.max(0, total.value - removed)
        }
      }
      ElMessage({ message: t('restoreFailedMsg'), type: 'error', plain: true })
    })
    restoreLocal()
    // 乐观删除的接口可能还在跑：等本批所有删接口落定后再发恢复，否则恢复先落、删除后落
    const pendings = emailIds.map(id => pendingDeletes.get(id)).filter((p): p is Promise<void> => !!p)
    if (pendings.length) Promise.all(pendings).then(restoreServer)
    else restoreServer()
  } else if (action === 'markRead') {
    emailUnread(items[0].emailId)
  } else if (action === 'markUnread') {
    emailRead(items[0].emailId)
  }
}
// 详情页删除的撤销交接：详情页删成功后把待撤销写进 store（pendingUndo），
// 本列表收到后弹撤销提示条；immediate 保证垃圾箱这种非 keep-alive 视图
// 回来时重挂载也能接上；只接自己视图的、5 秒内的，过期作废
watch(() => emailStore.pendingUndo, (pending) => {
  if (!pending) return
  if (pending.view !== props.type) return
  if (Date.now() - pending.ts > UNDO_TOAST_MS) {
    emailStore.pendingUndo = null
    return
  }
  emailStore.pendingUndo = null
  showUndoToast('delete', pending.items)
}, { immediate: true })
function onRowTouchStart(e: TouchEvent, email: EmailRow) {
  // 细指针桌面端不启用长按（用复选框）；窄屏或粗指针设备都启用（宽屏触屏设备以前因 isMobile 门进不来长按）
  if (!isMobile.value && uiStore.finePointer) return;
  const t = e.touches[0];
  touchStartX = t.clientX;
  touchStartY = t.clientY;
  pressingEmail = email;
  email.pressing = true;
  // 滑动手势初始化：已进入多选模式时禁用滑动（点按是勾选/取消勾选）
  if (swipeEnabled.value && !selectMode.value) {
    swipeEmail = email;
    swipeRowWidth = (e.currentTarget as HTMLElement).offsetWidth || 0;
    swipeDecision = 'pending';
  }
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    longPressTimer = undefined;
    if (!email.checked && isSelectMax.value) return;
    email.checked = true;
    suppressClickUntil = Date.now() + 600;
    if (navigator.vibrate) navigator.vibrate(10);
  }, 350);
}
function onRowTouchMove(e: TouchEvent) {
  const t = e.touches[0];
  const dx = t.clientX - touchStartX;
  const dy = t.clientY - touchStartY;
  // 方向决策：横向位移占主导且超过 10px 时接管为横滑；竖向占主导时交给滚动
  if (swipeEmail && swipeDecision === 'pending' && !selectMode.value) {
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swipeDecision = 'swipe';
      swipeState.dragging = true;
      // 开始横滑就取消长按计时
      clearTimeout(longPressTimer);
      longPressTimer = undefined;
      if (pressingEmail) {
        pressingEmail.pressing = false;
        pressingEmail = null;
      }
    } else if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
      swipeDecision = 'scroll';
    }
  }
  if (swipeDecision === 'swipe' && swipeEmail) {
    // 跟手平移：手指划多远行跟多远，最多滑满整行宽；右滑只在可标已读/未读时允许
    let offset = dx;
    const maxDrag = swipeRowWidth;
    if (offset < -maxDrag) offset = -maxDrag;
    if (offset > 0) {
      if (!canSwipeRight(swipeEmail)) offset = 0;
      else if (offset > maxDrag) offset = maxDrag;
    }
    swipeState.emailId = swipeEmail.emailId;
    swipeState.offset = offset;
    // 横滑时拦掉浏览器默认行为（下拉刷新、滚动串位），竖滑已由 touch-action: pan-y 交给浏览器
    e.preventDefault();
    return;
  }
  if (!longPressTimer) return;
  if (Math.abs(dx) > 20 || Math.abs(dy) > 20) {
    clearTimeout(longPressTimer);
    longPressTimer = undefined;
    if (pressingEmail) {
      pressingEmail.pressing = false;
      pressingEmail = null;
    }
  }
}
function onRowTouchEnd() {
  clearTimeout(longPressTimer);
  longPressTimer = undefined;
  if (pressingEmail) {
    pressingEmail.pressing = false;
    pressingEmail = null;
  }
  // 横滑收尾：没过阈值弹回原位；过了阈值先让行滑满整行宽出去（0.2s 过渡），
  // 行完全滑走后再执行动作——删信的行就此消失，标已读的行随后滑回来。
  // 只要行移动过就吞掉随后合成的 click，防误开邮件。
  if (swipeDecision === 'swipe' && swipeEmail) {
    const offset = swipeState.offset;
    const email = swipeEmail;
    const threshold = swipeThreshold();
    if (Math.abs(offset) > 10) {
      suppressClickUntil = Date.now() + 600;
    }
    if (offset <= -threshold || (offset >= threshold && canSwipeRight(email))) {
      const dir = offset < 0 ? -1 : 1;
      // 先把行滑出去：去掉 swiping（恢复 transform 0.2s 过渡），偏移拉满整行宽
      swipeState.dragging = false;
      swipeState.offset = dir * swipeRowWidth;
      window.setTimeout(() => {
        if (dir < 0) {
          // 先记下行原来的位置：撤销时把行原样插回去，不用整列重拉
          const undoIndex = emailList.findIndex(e => e.emailId === email.emailId)
          if (props.type === 'all-email' || props.type === 'trash') {
            // 有确认框的视图：先弹窗，确认后再删；取消/失败则行滑回来
            Promise.resolve(swipeDelete(email)).then(done => {
              // 回收站里删的是彻底删除、恢复不了，不弹撤销提示（确认弹窗就是兜底）
              if (done && props.type !== 'trash') {
                showUndoToast('delete', [{ emailId: email.emailId, email, index: undoIndex }])
              } else if (swipeState.emailId === email.emailId) {
                swipeState.emailId = null;
                swipeState.offset = 0;
                swipeState.dragging = false;
              }
            });
          } else {
            // 无确认框的视图：乐观删除——行立刻拼掉、提示条立刻出现，接口在后台跑；
            // 接口慢（0.5-5 秒）时也不让用户干等红底（用户 2026-11-21 反馈左滑后卡一下才有效果）。
            // 手动拼行不用 deleteEmail：它会触发补拉，补拉回来的总数是删之前的、会把计数盖错
            const at = emailList.findIndex(e => e.emailId === email.emailId)
            if (at > -1) {
              emailList.splice(at, 1)
              total.value = Math.max(0, total.value - 1)
              if (noLoading.value) total.value = emailList.length
            }
            // 行已拼掉，滑动状态顺手清掉（否则这封邮件以后再出现——比如别的设备
            // 恢复了它、重拉把它拉回来——会带着滑出偏移渲染，红底露着）
            if (swipeState.emailId === email.emailId) {
              swipeState.emailId = null
              swipeState.offset = 0
              swipeState.dragging = false
            }
            showUndoToast('delete', [{ emailId: email.emailId, email, index: undoIndex }])
            const deletePromise = props.emailDelete([email.emailId]).then(() => {
              sidebarStore.refreshUnread()
              ignoreDeleteIds.add(email.emailId)
              emailStore.pushDeleteIds([email.emailId])
            }).catch(() => {
              // 删失败：行放回去、提示条收掉、告诉用户没删成
              if (swipeState.emailId === email.emailId) {
                swipeState.emailId = null;
                swipeState.offset = 0;
                swipeState.dragging = false;
              }
              if (!emailList.some(e => e.emailId === email.emailId)) {
                emailList.splice(Math.max(0, Math.min(undoIndex < 0 ? emailList.length : undoIndex, emailList.length)), 0, email)
                if (noLoading.value) total.value = emailList.length
                else total.value++
              }
              undoToast.visible = false
              ElMessage({ message: t('delFailedMsg'), type: 'error', plain: true })
            })
            pendingDeletes.set(email.emailId, deletePromise)
            deletePromise.finally(() => {
              // 只清自己的槽位：连续删两封时，先一次的 finally 不能把后一次的句柄清掉
              if (pendingDeletes.get(email.emailId) === deletePromise) pendingDeletes.delete(email.emailId)
            })
          }
        } else {
          // 标已读/未读：先记方向（swipeToggleRead 会立刻翻转本地状态），动作发出后行滑回来并弹出撤销提示
          const wasUnread = email.unread === emailConst.unread.UNREAD
          swipeToggleRead(email);
          showUndoToast(wasUnread ? 'markRead' : 'markUnread', [{ emailId: email.emailId }])
          if (swipeState.emailId === email.emailId) {
            swipeState.emailId = null;
            swipeState.offset = 0;
            swipeState.dragging = false;
          }
        }
      }, 220);
    } else {
      swipeState.emailId = null;
      swipeState.offset = 0;
      swipeState.dragging = false;
    }
  }
  swipeEmail = null;
  swipeDecision = 'pending';
}
// 手势被浏览器接管时（竖滑滚动、系统打断）：只复位状态，不执行动作
function onRowTouchCancel() {
  clearTimeout(longPressTimer);
  longPressTimer = undefined;
  if (pressingEmail) {
    pressingEmail.pressing = false;
    pressingEmail = null;
  }
  swipeState.emailId = null;
  swipeState.offset = 0;
  swipeState.dragging = false;
  swipeEmail = null;
  swipeDecision = 'pending';
}

function handleList(list: EmailRow[]) {
  list.forEach(email => {
    email.formatCreateTime = fromNow(email.createTime);
    email.test = t('received')
    const av = avatarFor(email);
    email.avatarLetter = av.letter;
    email.avatarColor = av.color;
    email.avatarBrand = av.brand;
    email.avatarBrandDomain = av.brandDomain;
    const statusIconMap: Record<number, {label: string; color: string; bg: string; content: string}> = {
      0: { label: t('receivedTag'), color: '#2E7D32', bg: '#E4F3E6', content: t('received') },
      1: { label: t('sentTag'), color: '#1D5FD6', bg: '#E3EDFD', content: t('sent') },
      2: { label: t('sentTag'), color: '#1D5FD6', bg: '#E3EDFD', content: t('delivered') },
      3: { label: t('bouncedTag'), color: '#C62828', bg: '#FBE7E7', content: t('bounced') },
      8: { label: t('bouncedTag'), color: '#C62828', bg: '#FBE7E7', content: t('bounced') },
      4: { label: t('complainedTag'), color: '#9A6B00', bg: '#FBF0D3', content: t('complained') },
      5: { label: t('delayedTag'), color: '#9A6B00', bg: '#FBF0D3', content: t('delayed') },
      7: { label: t('noRecipientTag'), color: '#9A6B00', bg: '#FBF0D3', content: t('noRecipient') },
    };

    email.statusIcon = statusIconMap[email.status ?? -1];
    if (props.type === 'all-email' && email.isDel === 2 && email.statusIcon) {
      email.statusIcon.color = 'var(--el-color-info)'
      email.statusIcon.content = t('deletedMailStatus', {status: email.statusIcon.content})
    }
    applyHighlight(email);
  })
}

const highlightField = computed(() => props.searchParams.text?.trim() ? props.searchParams.type : '')

function applyHighlight(email: EmailRow) {
  // 已发送列表显示收件人名（上游 d6e12fe），其余显示发件人名
  email.nameHtml = props.type === 'send'
    ? renderHighlight(recipientNames(email), 'recipientName')
    : renderHighlight(email.name, 'sender');
  email.subjectHtml = renderHighlight(email.subject, 'subject');
  email.listHtml = renderHighlight(props.type === 'draft' ? email.text : email.summary, 'content');
  email.senderEmailHtml = renderHighlight(email.sendEmail, 'senderAddress');
  email.recipientEmailHtml = renderHighlight(email.receiveEmail?.join(',') || firstRecipient(email), 'recipientAddress');
}

// 收件地址：收件人存在 recipient JSON 里（已发邮件的 to_email 为空），取第一个收件地址
function firstRecipient(email: EmailRow) {
  try {
    const list = JSON.parse(email.recipient || '[]')
    if (Array.isArray(list) && list.length > 0) return list[0].address || ''
  } catch (e) {}
  return email.toEmail || ''
}

watch([() => props.searchParams.text, () => props.searchParams.type], () => {
  emailList.forEach(applyHighlight);
})

function refresh() {
  emit('refresh-before')
  checkAll.value = false;
  isIndeterminate.value = false;
  getEmailList(true).then(ok => {
    if (ok) emit('refresh-success')
  }).catch(() => {})
}

function refreshList() {
  checkAll.value = false;
  isIndeterminate.value = false;
  getEmailList(true).catch(() => {});
}

// 静默重拉（跨设备同步用）：不显示加载圈、不回顶、不清勾选，后台把新行拉进来
function silentRefresh() {
  // 失败不抛 rejection（调用方多处不处理，会变未处理 rejection），改标脏下次切回来再拉
  return getEmailList(true, true).catch(() => { needsRefresh = true; return false })
}

function loadData() {
  getEmailList()
}


function escapeHtml(value: unknown) {
  return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
}

function renderHighlight(value: unknown, field: string) {
  const text = value == null ? '' : String(value)
  if (!text) return '\u200B'
  // 往来邮件按对方地址搜：发件/收件地址都高亮
  const hit = field === highlightField.value
    || (highlightField.value === 'correspondent' && ['senderAddress', 'recipientAddress'].includes(field))
  const keyword = hit && props.searchParams.text?.trim()
  if (!keyword) return escapeHtml(text)
  const pattern = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  let html = ''
  let lastIndex = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    html += escapeHtml(text.slice(lastIndex, index))
    html += `<mark class="search-hit">${escapeHtml(match[0])}</mark>`
    lastIndex = index + match[0].length
  }
  html += escapeHtml(text.slice(lastIndex))
  return html
}

</script>
<style lang="scss" scoped>
:deep(.search-hit) {
  background-color: var(--search-hit-background);
  color: inherit;
  padding: 0;
  border-radius: 2px;
}


.email-container {
  display: grid;
  grid-template-rows: 1fr;
  grid-template-columns: 1fr;
  padding: 0;
  font-size: 14px;
  color: var(--el-text-color-primary);
  overflow: hidden;
  height: 100%;
}

/* 三栏阅读：列表固定 380px（窄窗口不超过 45%），正文占剩余宽度 */
.email-container.three-pane {
  grid-template-columns: min(var(--list-w, 380px), 70%) minmax(0, 1fr);
}

/* 三栏阅读：列表只有 380px 宽，行改用堆叠式（同窄屏布局），主题/摘要/日期不再被截断；
   日期从行右侧（.email-right）移到发件人行（.phone-time），跟窄屏一致 */
.email-container.three-pane {
:deep(.email-row) {
    height: 88px;
    &.all-email {
      height: 114px;
    }
    .title-column {
      grid-template-columns: 1fr !important;
      gap: 3px !important;
    }
    .title {
      grid-template-columns: 1fr;
      gap: 3px;
      padding-right: 15px;
      .email-sender {
        .email-status {
          flex-direction: row;
          gap: 5px;
        }
        .name {
          grid-template-columns: auto auto 1fr;
          > span:last-child {
            display: flex;
          }
        }
        .phone-time {
          display: block;
        }
      }
      .email-text {
        grid-template-columns: 1fr;
        .email-content {
          padding-left: 0;
          margin-top: 0;
        }
      }
    }
    .email-right {
      display: none;
    }
    .email-text-skeleton {
      .text-skeleton-one {
        width: 40%;
      }
      .text-skeleton-two {
        display: block;
        width: 100%;
      }
    }
  }
  .pc-star {
    display: none;
  }
  .phone-star {
    display: block;
    align-self: end;
    padding-right: 16px;
    padding-top: 8px;
  }
  .star-pd {
    padding-top: 6px !important;
  }
}

.list-col {
  display: grid;
  grid-template-rows: auto 1fr;
  height: 100%;
  overflow: hidden;
  min-width: 0;
}

.pane-divider {
  position: absolute;
  left: -4px;
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: col-resize;
  z-index: 5;
}
.reading-pane {
  height: 100%;
  overflow: hidden;
  border-left: 1px solid var(--el-border-color-lighter);
  min-width: 0;
  position: relative;
}

/* 三栏下两个切换按钮（切回列表 + 账号栏）：放阅读栏右上角，叠在正文工具栏行里
   （top 9px + 高 20px，跟正文工具栏的图标行对齐；那行右侧是空的，不会撞上） */
.reading-pane-toggles {
  position: absolute;
  top: 9px;
  right: 15px;
  height: 20px;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--el-text-color-primary);
  cursor: pointer;
}

.reading-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: var(--el-text-color-secondary);
  font-size: 14px;
}

.scroll {
  margin: 0;
  height: 100%;
  overflow: hidden;

  .virtual {
    will-change: scroll-position;
  }

  .empty {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100%;
    width: 100%;
  }

  .noLoading {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 15px 0 0 0;
    color: var(--secondary-text-color);
  }

  .follow-loading {
    height: 60px;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .loading {
    display: flex;
    justify-content: center;
    align-items: center;
    background: var(--loadding-background);
    height: 100%;
    width: 100%;
    position: absolute;
    z-index: 1;
    top: 0;
    left: 0;
  }

  .loading-show {
    transition: all 200ms ease 200ms;
    opacity: 1;
  }

  .loading-hide {
    pointer-events: none;
    transition: var(--loading-hide-transition);
    opacity: 0;
  }
}

/* 滑动手势外壳：背景层在行后面，行平移时露出来 */
.email-row-wrap {
  position: relative;
  height: 100%;
}
.swipe-bg {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  color: #fff;
  z-index: 0;
}
.swipe-bg-delete {
  background: #F56C6C;
  justify-content: flex-end;
  padding-right: 24px;
}
.swipe-bg-read {
  background: var(--el-color-primary);
  justify-content: flex-start;
  padding-left: 24px;
}

/* 撤销恢复的行：从 0 高长出来，下面的行被往下顶（虚拟列表是流式布局，
   行高变化会推开下方的行；满高走 --restore-h，跟当前行高一致，跑完类就摘掉）；
   不做透明度：透明度动画会建合成层、结束拆层时闪一下（用户 2026-11-21 反馈长完闪烁）；
   fill both 让终态保持到摘类，不留 0.28s 到 0.32s 之间的空隙 */
.email-row-wrap.row-restored {
  height: auto;
  overflow: hidden;
  animation: row-restore-in 0.28s ease-out both;
}
@keyframes row-restore-in {
  from { max-height: 0; }
  to { max-height: var(--restore-h, 88px); }
}

/* 撤销提示条：深底白字，照用户发的参考图（勾 + 文案 + 右侧撤销）；
   bottom 留 96px，避开右下角的写信悬浮按钮 */
.undo-toast {
  position: fixed;
  left: 16px;
  right: 16px;
  bottom: 96px;
  max-width: 480px;
  margin: 0 auto;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: 12px;
  background: #2b2b2b;
  color: #fff;
  border-radius: 8px;
  padding: 12px 16px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, .3);
}
.undo-toast-icon {
  flex-shrink: 0;
}
.undo-toast-text {
  font-size: 14px;
  flex: 1;
  min-width: 0;
}
.undo-toast-btn {
  flex-shrink: 0;
  background: none;
  border: none;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  padding: 4px 8px;
  margin: -4px -8px -4px 0;
  cursor: pointer;
}
.undo-toast-enter-active, .undo-toast-leave-active {
  transition: opacity .25s, transform .25s;
}
.undo-toast-enter-from, .undo-toast-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

:deep(.email-row) {
  display: flex;
  padding: 8px 0;
  justify-content: space-between;
  box-shadow: var(--header-actions-border);
  cursor: pointer;
  align-items: center;
  position: relative;
  z-index: 1;
  /* touch-action: pan-y：竖滑交给浏览器滚动，横滑由手势逻辑接管 */
  touch-action: pan-y;
  transition: background 0.15s ease-in-out, box-shadow 0.15s ease-in-out, transform 0.2s ease-out;
  height: 48px;
  @media (max-width: 1366px) {
    height: 88px;
  }

  @media (pointer: coarse) {
    /* 触屏 */
    user-select: none;
    -webkit-touch-callout: none;
  }

  /* 按下反馈：手指一碰上行就高亮 + 头像微缩，长按等待时手感跟手 */
  &.pressing {
    background: var(--el-fill-color-light);
    .sender-avatar {
      transform: scale(0.92);
    }
  }
  /* 滑动中：跟手平移不要过渡动画；行本身不透明，盖住背后的色块 */
  &.swiping {
    transition: background 0.15s ease-in-out, box-shadow 0.15s ease-in-out;
    background: var(--el-bg-color);
  }
  /* 三栏阅读：正文里正在看的那封，在列表里高亮 */
  &.selected {
    background: var(--el-color-primary-light-9);
  }
  &.all-email {
    height: 65px;
    @media (max-width: 1366px) {
      height: 114px;
    }
  }
  .user-info {
    display: flex;
    flex-wrap: wrap;
    column-gap: 10px;
    margin-top: 0;
    margin-bottom: 0;
    color: var(--email-scroll-content-color);
    font-size: 13px;
    row-gap: 2px;

    .user, .account {
      flex: 0 1 auto;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      transition: all 300ms;
      line-height: 1.6;
      max-width: 300px;
      min-width: 0;

      @media (max-width: 1223px) {
        max-width: 280px;
      }

      span:first-child {
        position: relative;
      }

      span:last-child {
        margin-left: 0;
      }
    }
  }

  .checkbox {
    display: flex;
    padding-left: 15px;
    padding-right: 20px;
    justify-content: center;
  }

  .all-email-checkbox {
    display: flex;
    padding-left: 15px;
    padding-right: 20px;
    justify-content: center;
    @media (min-width: 1367px) {
      justify-content: start;
      height: 100%;
      align-self: start;
      padding-bottom: 30px;
    }
  }

  /* 发件人头像：移动端 40px，与复选框共用一个位置（长按进入选择模式时互换，不移位）；
     右间距 16px：头像与内容列之间留白加大一点（骨架屏 skeleton 里有一份同样的边距，改这边要同步改那边） */
  .avatar-slot {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    align-self: flex-start;
    margin: 0 16px 0 15px;
  }

  /* 选择模式下已勾选的行：浅色圆底 + 品牌色对勾（跟随当前主题主色） */
  .avatar-checked {
    background: var(--el-color-primary-light-7);
    color: var(--el-color-primary);
  }

  .sender-avatar {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 17px;
    font-weight: 600;
    flex-shrink: 0;
    user-select: none;
    -webkit-user-select: none;
    transition: transform 0.15s ease;
  }

  /* 品牌头像：白底圆圈 + 品牌 logo（细边框在白底列表上勾出圆圈轮廓） */
  .brand-avatar {
    background: #fff;
    border: 1px solid var(--el-border-color-lighter);
    img {
      width: 60%;
      height: 60%;
      object-fit: contain;
    }
  }

  .title-column {
    @media (max-width: 1366px) {
      grid-template-columns: 1fr !important;
      gap: 3px !important;
    }
  }

  .title {
    flex: 1;
    display: grid;
    grid-template-columns: 240px 1fr;
    @media (max-width: 1366px) {
      padding-right: 15px;
    }
    @media (max-width: 1366px) {
      grid-template-columns: 1fr;
      gap: 3px;
    }

    .email-sender {
      color: var(--el-text-color-primary);
      display: grid;
      grid-template-columns: auto 1fr auto;

      .email-status {
        display: flex;
        align-items: center;
      }

      .name {
        display: grid;
        gap: 5px;
        grid-template-columns: auto auto 1fr;
        /* 发件人名字加大加粗（照手机邮箱 App 的列表样式，未读时外层再加粗到 700） */
        font-size: 18px;
        font-weight: 600;
        /* 电脑端（鼠标设备）名字恢复之前样式，不加大加粗；未读时继承外层 bold */
        @media (pointer: fine) {
          font-size: 15px;
          font-weight: 500;
        }

        > span:last-child {
          display: flex;
          align-items: center;
        }

        @media (min-width: 1366px) {
          grid-template-columns: 1fr auto;
          > span:last-child {
            display: none;
          }
        }

        > span:first-child {
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }

        .name-skeleton {
          width: 150px;
          height: 1rem;
          @media (max-width: 767px) {
            width: 130px;
          }
        }
      }

      .phone-time {
        font-weight: normal;
        font-size: 12px;
        @media (min-width: 1367px) {
          display: none;
        }
      }
    }

    .email-text-skeleton {
      .text-skeleton-one {
        width: 80%;
        height: 16px;
        @media (max-width: 1366px) {
          width: 40%;
        }
        @media (max-width: 767px) {
          width: 70%;
        }
      }

      .text-skeleton-two {
        width: min(300px, 100%);
        height: 16px;
        @media (min-width: 1367px) {
          display: none;
        }
        @media (max-width: 1366px) {
          width: 100%;
        }
      }
    }

    .email-text {
      display: grid;
      grid-template-columns: auto 1fr;
      @media (max-width: 1366px) {
        grid-template-columns: 1fr;
      }

      .email-subject {
        display: flex;
        align-items: center;
        gap: 6px;
        overflow: hidden;
        white-space: nowrap;
        min-width: 0;
        @media (min-width: 1367px) {
          padding-left: 5px;
        }
      }

      .code-tag {
        flex: 0 0 auto;
        max-width: 170px;
        height: 20px;
        line-height: 20px;
        font-size: 14px;
        color: var(--el-text-color-primary);
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        cursor: pointer;
      }

      .subject-text {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        min-width: 0;
        font-size: 14px;
        font-weight: 500;
        color: var(--el-text-color-primary);
      }

      .email-content {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        padding-left: 10px;
        font-size: 13px;
        color: var(--email-scroll-content-color);
        @media (max-width: 1366px) {
          padding-left: 0;
          margin-top: 0;
        }
      }
    }
  }


  .email-right {
    text-align: right;
    font-size: 12px;
    white-space: nowrap;
    display: flex;
    padding-left: 15px;
    align-items: center;
    @media (max-width: 1366px) {
      display: none;
    }
  }

  .email-right-skeleton {
    @media (max-width: 1366px) {
      display: none;
    }
  }

  /* 悬停底色只在真正有悬停能力的设备上生效：触屏上 :hover 点按后会粘住不消失，
     取消勾选后行还留着选中一样的底色；勾选态底色是真实状态，不受影响 */
  @media (hover: hover) {
    &:hover {
      background-color: var(--email-hover-background);
      z-index: 0;
    }
  }

  &.right-checked,
  &.right-checked:hover {
    background-color: var(--email-right-click-background);
  }

  &[data-checked="true"],
  &[data-checked="true"]:hover,
  &.right-checked[data-checked="true"],
  &.right-checked[data-checked="true"]:hover {
    background-color: var(--email-hover-background);
  }
}


.phone-star {
  display: none;
}

.pc-star {
  display: flex;
  width: 40px;
}

@media (max-width: 1366px) {
  .pc-star {
    display: none;
  }
  .phone-star {
    display: block;
    align-self: end;
    padding-right: 16px;
    padding-top: 8px;
  }
  .star-pd {
    padding-top: 6px !important;
  }
}

.email-time {
  padding-right: v-bind(timePaddingRight);
}

:deep(.el-scrollbar__view) {
  height: 100%;
}

.header-actions {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  box-shadow: var(--header-actions-border);

  /* 全选框：Element Plus 默认高 32px 还带 30px 右边距，勾选时一出现就把顶栏撑高；
     压到图标高度 20px、右边距清零（grid gap 已提供间距），勾选与未勾选顶栏等高 */
  .el-checkbox {
    height: 20px;
    margin-right: 0;
  }

  /* 触屏端勾选框左移 16px（中心线对准下面邮件行的头像中心 12 + 16 + 7 = 35 = 15 + 20）；
     触屏上顶栏再收紧一点（gap 6px、横向内边距 6px）：收件箱 3 按钮 + ⋮ 实测要 280px、
     顶栏只有 278px，差 2px 就被收掉一个（用户 2026-11-21 实测反馈）；电脑端宽度够，不动 */
  @media (pointer: coarse) {
    gap: 6px;
    padding: 8px 6px;
    .el-checkbox {
      margin-left: 16px;
    }
  }

  .header-left {
    display: flex;
    /* 永远不换行：放不下的按钮由 tucked/updateTuck 从右往左收进 ⋮ 菜单；
       min-width: 0 让 1fr 列能被压窄，scrollWidth 才能量出真实溢出 */
    flex-wrap: nowrap;
    overflow: hidden;
    min-width: 0;
    align-items: center;
    position: relative;
    column-gap: 8px;
    /* 左内边距由模板里的 :style 绑定定（触屏 19px 对齐内容列、电脑端用 actionLeft），这里不写 */
    color: var(--el-text-color-primary);;
  }

  .header-right {
    display: grid;
    /* 三项：计数 + 三栏切换 + 账号栏切换，之前只有两列，第三个会被挤到下一行 */
    grid-template-columns: auto auto auto auto;
    align-items: start;
    /* 窄窗口（<1367px，如 1366 笔记本）时复选框隐藏，header-right 落进 1fr 列被拉满宽，
       auto 列默认会被拉伸均分，图标会被推到行中间去；贴紧右端，跟宽屏一致 */
    justify-content: end;
    height: 100%;
    color: var(--el-text-color-primary);;

    .email-count {
      white-space: nowrap;
      margin-top: 6px;
    }

    .trash-cleanup-hint {
      white-space: nowrap;
      margin-top: 6px;

      @media (width < 390px) {
        &.has-selection {
          display: none;
        }
      }

      &:has(+ .email-count) {
        margin-right: 15px;

        @media (min-width: 1367px) {
          margin-right: 20px;
        }
      }
    }

    .email-count {
      white-space: nowrap;
      margin-top: 6px;
    }
  }

  .icon {
    font-size: 18px;
    cursor: pointer;
  }

  .reload {
    margin-left: 2px;
  }

  .more-icon {
    margin-top: 8px;
    margin-left: 8px;
  }
}

/* 顶栏间距全站统一写在 .header-actions 基准值里，三栏/触屏不再另写一套（2026-11-21） */





:deep(.el-dropdown-menu__item:last-child) {
  padding-bottom: 10px;
}

:deep(.el-dropdown-menu__item:first-child) {
  padding-top: 10px;
}

:deep(.el-dropdown-menu__item) {
  padding-right: 14px;
  padding-left: 14px;
}

.unread {
  height: 6px;
  width: 6px;
  background: var(--el-color-primary);
  margin-bottom: 2px;
  margin-right: 5px;
  border-radius: 50%;
  display: inline-block;
  justify-content: center;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

.pair-icon { cursor: pointer; }
.pair-list { min-height: 60px; }
.pair-row { display: flex; align-items: center; gap: 10px; padding: 10px 8px; border-radius: 8px; cursor: pointer; }
.pair-row:hover { background: var(--el-fill-color-light); }
.pair-account { font-size: 14px; }
.pair-meta { font-size: 12px; color: var(--regular-text-color); margin-top: 2px; }
.status-tag { display: inline-flex; align-items: center; justify-content: center; padding: 2px 7px; height: 19px; font-size: 11px; font-weight: 600; line-height: 1; border-radius: 999px; flex: none; }
.addr-arrow { opacity: .55; margin-right: 10px; }
.addr-label { opacity: .75; margin-right: 6px; }
:deep(.email-row.all-email .title) { line-height: 1.5; }
:deep(.email-row.all-email .email-text) { gap: 3px; }
.user-info .account { display: flex; align-items: center; min-width: 0; }
:deep(.email-row.all-email .user-info) { flex-wrap: nowrap; }
:deep(.email-row.all-email .user-info .user), :deep(.email-row.all-email .user-info .account) { min-width: 0; white-space: nowrap; line-height: 1.6; }
@media (max-width: 599px) {
  :deep(.email-row.all-email) { height: 136px; }
  :deep(.email-row.all-email .user-info) { flex-direction: column; flex-wrap: nowrap; row-gap: 0; }
  :deep(.email-row.all-email .user-info .user), :deep(.email-row.all-email .user-info .account) {
    overflow: hidden; text-overflow: ellipsis;
  }
}
</style>
