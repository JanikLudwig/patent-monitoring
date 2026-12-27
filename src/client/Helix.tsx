import { useEffect, useRef } from 'react'

// Project a pair of twisting, tapered point meshes with fine base-pair rungs.
export function Helix() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const draw = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight
      const ratio = Math.min(3, window.devicePixelRatio || 1)
      canvas.width = w * ratio
      canvas.height = h * ratio
      if (!w || !h) return
      ctx.scale(w * ratio / 680,h * ratio / 200)
      ctx.clearRect(0,0,680,200)
      for (let x=2; x<=680; x+=16) for (let y=6; y<200; y+=16) {
        ctx.fillStyle = 'rgba(255,175,125,0.22)'
        ctx.fillRect(x,y,1,1)
      }
      const point = (t: number, phase: number, r: number) => {
        const a = t * Math.PI * 3.2 + phase - 0.6
        const amp = 53 + 13*Math.sin(t*5)
        const z = Math.cos(a) * r
        return [t*710-18 + z*26, 132-60*t + Math.sin(a)*amp*r, z]
      }
      for (let n=0; n<=90; n++) {
        const t = n/90
        const [x,y,z] = point(t,0,1)
        const [x2,y2] = point(t,Math.PI,1)
        ctx.beginPath()
        ctx.moveTo(x,y)
        ctx.lineTo(x2,y2)
        ctx.lineWidth = n%3===0 ? 0.9 : 0.5
        ctx.strokeStyle = 'rgba(240,96,66,0.46)'
        ctx.stroke()
        for (let j = 0;j<=25;j++) {
          const s=j/25
          ctx.fillStyle = `rgba(245,108,76,${.23 + (1-s*2)*z*.18})`
          ctx.fillRect(x+(x2-x)*s,y+(y2-y)*s,1.3,1.3)
        }
      }
      for (const phase of [0,Math.PI]) {
        for (let i=-12;i<=12;i++) {
          const v = i/12
          for (let j=0;j<=243;j++) {
            const t=j/243
            const [x,y,z] = point(t,phase+v*.54,1+v*.17)
            const f = (z+1.2)/2.4
            const a = (.28+f*.7) * (1-.6*Math.abs(v))
            ctx.fillStyle = `rgba(255,${78+65*f},${50+55*f},${a})`
            ctx.beginPath()
            ctx.arc(x,y,.44+f*.86,0,Math.PI*2)
            ctx.fill()
          }
        }
      }
      ctx.fillStyle = 'rgba(255,174,135,.62)'
      for (const [x,y] of [[114,54],[338,166],[482,38],[594,134]]) {
        ctx.fillRect(x-4,y,9,1)
        ctx.fillRect(x,y-4,1,9)
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  },[])
  return <canvas aria-hidden="true" className="helix" ref={ref} />
}
