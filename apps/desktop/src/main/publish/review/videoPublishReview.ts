import {createHash} from 'node:crypto';
import type {PublishJobPayload} from '@gravity/core';
import {getSetting,setSetting} from '../../storage';

type ReviewPayload=Pick<PublishJobPayload,'variantId'|'title'|'body'|'hashtags'|'videoPath'|'coverPaths'|'bilibili'>;
function reviewKey(taskId:string,accountId:string,payload:ReviewPayload){
  const snapshot=[taskId,accountId,payload.variantId,payload.title.trim(),payload.body,payload.hashtags,payload.videoPath,payload.coverPaths,payload.bilibili?.category,payload.bilibili?.declaration];
  return 'video_publish_review:'+createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}
export function videoDigest(bytes:Buffer){return createHash('sha256').update(bytes).digest('hex');}
export function confirmVideoReview(taskId:string,accountId:string,payload:ReviewPayload,digest:string){
  setSetting(reviewKey(taskId,accountId,payload),digest);
}
export class VideoReviewRequired extends Error {}
export function requireVideoReview(taskId:string,accountId:string,payload:ReviewPayload,digest:string){
  if(getSetting(reviewKey(taskId,accountId,payload))!==digest)throw new VideoReviewRequired('请在任务发布页核对当前成片和制作要求，确认这一版可以发布。');
}
