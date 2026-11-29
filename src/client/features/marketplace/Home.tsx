import { ClipboardList, MessageSquare, Search, Tag } from 'lucide-react';
import { Link } from 'react-router';
import { FeaturedGrid } from './MarketplacePreview';

const steps = [
  { icon: Search, title: 'Find a car', text: 'Start with the make, mileage and budget that fit your needs.' },
  { icon: ClipboardList, title: 'Check the details', text: 'See which details come from the seller and which are unverified.' },
  { icon: MessageSquare, title: 'Contact the seller', text: 'Ask about the car and confirm details before taking the next step.' },
];

export function Home() {
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <img className="hero-photo" src="/images/hero.webp" alt="" width="1599" height="900" fetchPriority="high" />
        <div className="container hero-content">
          <h1 id="hero-title">Buy smarter.<br /><span>Sell with confidence.</span></h1>
          <p>Explore used cars in India and see what each seller claims before you get in touch.</p>
          <div className="hero-actions">
            <Link className="button button-primary" to="/cars"><Search aria-hidden="true" size={18} /> Browse cars</Link>
            <Link className="button button-secondary" to="/login"><Tag aria-hidden="true" size={18} /> Sell a car</Link>
          </div>
        </div>
      </section>
      <section className="container content-section" aria-labelledby="featured-heading">
        <div className="section-heading">
          <div>
            <h2 id="featured-heading">Featured cars</h2>
            <p>Fictional listings with illustrative photos and INR pricing.</p>
          </div>
          <Link className="text-link" to="/cars">Browse demo cars</Link>
        </div>
        <FeaturedGrid />
      </section>
      <section className="how-section" id="how-it-works" aria-labelledby="how-heading">
        <div className="container content-section">
          <div className="section-heading"><h2 id="how-heading">How it works</h2></div>
          <div className="step-grid">
            {steps.map(({ icon: Icon, title, text }) => (
              <article className="step" key={title}>
                <span className="step-icon"><Icon size={21} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
