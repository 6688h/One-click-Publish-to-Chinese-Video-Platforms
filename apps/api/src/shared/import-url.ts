import { BadRequestException } from "@nestjs/common";

export function assertImportUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException("素材地址不是有效 URL");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new BadRequestException("只允許不含帳密的 HTTP(S) 簽名下載地址");
  }
  return url;
}

