const MiB=1024*1024;
const coverFormatMessage='请选择 JPEG、PNG 或 WebP 图片。';

export async function prepareCoverUpload(file:File):Promise<string>{
 if(!file.size)throw new Error('所选图片为空，请选择另一张图片。');
 if(file.size>25*MiB)throw new Error('原图不能超过 25 MB，请先缩小图片再上传。');
 const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
 const matches=(offset:number,signature:number[])=>signature.every((byte,index)=>bytes[offset+index]===byte);
 const jpeg=matches(0,[0xff,0xd8,0xff]),png=matches(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
 const webp=matches(0,[0x52,0x49,0x46,0x46])&&matches(8,[0x57,0x45,0x42,0x50]);
 if(!jpeg&&!png&&!webp)throw new Error(coverFormatMessage);

 const url=URL.createObjectURL(file),image=new Image();
 try{
  image.src=url;
  await image.decode().catch(()=>{throw new Error('无法打开所选图片，请选择另一张图片。');});
  const scale=Math.min(1,768/image.naturalWidth,1080/image.naturalHeight);
  let upload:Blob=file;
  if(scale<1||file.size>384*1024){
   const canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
   canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
   const context=canvas.getContext('2d',{alpha:false});
   if(!context)throw new Error('无法缩小图片，请选用较小的图片。');
   context.fillStyle='#fff';
   context.fillRect(0,0,canvas.width,canvas.height);
   context.drawImage(image,0,0,canvas.width,canvas.height);
   upload=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(
    blob=>blob?resolve(blob):reject(new Error('无法缩小图片，请选用较小的图片。')),'image/jpeg',.84));
  }
  if(upload.size>2*MiB)throw new Error('处理后的图片仍大于 2 MB，请选用较小的图片。');
  return await new Promise<string>((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(String(reader.result).split(',',2)[1]||'');
   reader.onerror=()=>reject(new Error('无法读取所选图片，请重试。'));
   reader.readAsDataURL(upload);
  });
 }finally{URL.revokeObjectURL(url);}
}
