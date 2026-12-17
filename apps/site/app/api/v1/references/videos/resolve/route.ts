import {referenceVideosRequest} from '@/lib/api/referenceVideos';
export const runtime='nodejs';
export async function POST(req:Request){return referenceVideosRequest(req,'resolve');}
