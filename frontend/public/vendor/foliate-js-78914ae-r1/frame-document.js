// NAS Reader compatibility adapter; see PATCHES.md.
// srcdoc avoids Blob navigation failures in embedded browsers. Resource URLs
// already rewritten by foliate remain Blob URLs inside the document.
export async function loadFrameDocument(frame, src) {
    let markup
    if (src.startsWith('blob:')) {
        const response = await fetch(src)
        if (!response.ok) throw new Error('Unable to load EPUB chapter')
        const blob = await response.blob()
        const type = blob.type.split(';')[0]
        if (type.startsWith('image/') && type !== 'image/svg+xml') {
            markup = `<html><head></head><body style="margin:0"><img src="${src}" /></body></html>`
        } else {
            markup = await blob.text()
        }
        // Parse before insertion, and place the policy before any book content.
        const doc = new DOMParser().parseFromString(markup, 'text/html')
        doc.querySelectorAll('script,base,meta[http-equiv],iframe,object,embed,form')
            .forEach(el => el.remove())
        const policy = doc.createElement('meta')
        policy.httpEquiv = 'Content-Security-Policy'
        policy.content = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline' blob:; img-src blob: data:; font-src blob: data:; media-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"
        doc.head.prepend(policy)
        markup = '<!doctype html>' + doc.documentElement.outerHTML
    }
    await new Promise((resolve, reject) => {
        const clean = () => { clearTimeout(timer); frame.removeEventListener('load', loaded); frame.removeEventListener('error', failed) }
        const loaded = () => {
            // Ignore the initial empty iframe document.
            if (frame.contentDocument?.URL === 'about:blank') return
            clean(); resolve()
        }
        const failed = () => { clean(); reject(new Error('EPUB chapter failed to load')) }
        const timer = setTimeout(() => { clean(); reject(new Error('EPUB chapter load timed out')) }, 12000)
        frame.addEventListener('load', loaded)
        frame.addEventListener('error', failed)
        if (markup !== undefined) frame.srcdoc = markup
        else frame.src = src
    })
}
