import { SmoothScroll } from "@/components/landing/SmoothScroll";
import { Hero } from "@/components/landing/Hero";
import { FeaturesSection } from "@/components/landing/FeaturesSection";
import { ScholarSection } from "@/components/landing/ScholarSection";
import { RecordAiSection } from "@/components/landing/RecordAiSection";
import { TimelineSection } from "@/components/landing/TimelineSection";
import { SymptomsSection } from "@/components/landing/SymptomsSection";
import { DashboardPreviewSection } from "@/components/landing/DashboardPreviewSection";
import { AnalyticsSection } from "@/components/landing/AnalyticsSection";
import { ReportsSection } from "@/components/landing/ReportsSection";
import { FaqSection } from "@/components/landing/FaqSection";
import { PricingSection } from "@/components/landing/PricingSection";
import { Footer } from "@/components/landing/Footer";

export default function LandingPage() {
  return (
    <SmoothScroll>
      <div className="min-h-screen bg-ink text-text-primary">
        <Hero />
        <main>
          <FeaturesSection />
          <ScholarSection />
          <RecordAiSection />
          <TimelineSection />
          <SymptomsSection />
          <DashboardPreviewSection />
          <AnalyticsSection />
          <ReportsSection />
          <FaqSection />
          <PricingSection />
        </main>
        <Footer />
      </div>
    </SmoothScroll>
  );
}
