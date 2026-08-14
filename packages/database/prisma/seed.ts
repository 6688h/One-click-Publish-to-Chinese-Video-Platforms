import { AccountMode, Platform, PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const accounts = [
  { platform: Platform.DOUYIN, displayName: "我的抖音", mode: AccountMode.AUTO },
  { platform: Platform.KUAISHOU, displayName: "我的快手", mode: AccountMode.AUTO },
  { platform: Platform.BILIBILI, displayName: "我的B站", mode: AccountMode.AUTO },
  { platform: Platform.WECHAT_CHANNELS, displayName: "我的視頻號", mode: AccountMode.MANUAL },
  { platform: Platform.XIAOHONGSHU, displayName: "我的小紅書", mode: AccountMode.MANUAL },
];

async function main() {
  for (const account of accounts) {
    await prisma.platformAccount.upsert({
      where: {
        platform_displayName: {
          platform: account.platform,
          displayName: account.displayName,
        },
      },
      create: account,
      update: { mode: account.mode, enabled: true },
    });
  }
}

main()
  .finally(async () => prisma.$disconnect());
