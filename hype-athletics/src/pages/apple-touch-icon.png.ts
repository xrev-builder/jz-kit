// 180 x 180, solid white, no transparency (iPhone home screen and iMessage).
import { iconPng, png } from '../lib/icons';

export const GET = async () => png(await iconPng(180, { square: true }));
