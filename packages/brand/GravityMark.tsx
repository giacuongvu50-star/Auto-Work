/** The adjacent wordmark supplies the accessible name. */
export default function GravityMark({size=32,src='/brand/gravity-icon.png',className=''}:{size?:number;src?:string;className?:string}) {
 return <img src={src} width={size} height={size} alt="" aria-hidden="true" draggable={false} className={className} style={{display:'block',width:size,height:size,flexShrink:0,objectFit:'contain'}} />;
}
