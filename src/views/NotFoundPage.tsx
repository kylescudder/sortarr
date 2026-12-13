import { Link } from '@tanstack/react-router'

// Unknown URLs, for signed-in members only: the root route sends everyone
// else to sign-in first. The marquee, with nothing booked on this screen.
export function NotFoundPage() {
  return (
    <main className='mx-auto max-w-[980px] px-3.5 pb-16 sm:px-8'>
      <section className='bg-deep my-7 rounded-xl px-3 sm:px-7'>
        <div className='bulbs' aria-hidden='true' />
        <div className='letterboard text-deep rounded-sm px-5 py-6 sm:px-8'>
          <p className='font-display text-xl font-extrabold tracking-[0.14em] sm:text-[26px]'>
            SCREEN 404
          </p>
          <h1 className='font-display mt-2.5 mb-1.5 text-[clamp(32px,7vw,84px)] leading-[0.92] font-black tracking-[0.04em] uppercase'>
            This screen doesn’t exist
          </h1>
          <p className='mt-5 mb-5 max-w-xl text-sm text-[#47615d]'>
            Check the address, or pick your next film from the reel.
          </p>
          <Link
            to='/'
            className='bg-lamp text-deep inline-block rounded-full px-4.5 py-2.5 font-semibold'
          >
            Back to the reel
          </Link>
        </div>
        <div className='bulbs' aria-hidden='true' />
      </section>
    </main>
  )
}
